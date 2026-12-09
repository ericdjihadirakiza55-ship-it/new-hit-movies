import { db, auth } from "./firebase-config.js";
import {
    collection,
    getDocs,
    addDoc,
    doc,
    setDoc,
    updateDoc,
    deleteDoc,
    query,
    orderBy,
    limit
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-firestore.js";
import {
    onAuthStateChanged,
    signInWithEmailAndPassword,
    signOut
} from "https://www.gstatic.com/firebasejs/10.14.1/firebase-auth.js";

/* ---------- Quick Customization ---------- */
// 1. Paste your free TMDB v3 API key below to enable one-tap Auto-fill (TMDB).
const TMDB_API_KEY = "0c844485ec33942f3a3b39334429b694";

// 2. Add your frequent VJs here for one-tap filling under Interpreter.
const VJ_PRESETS = [
    // { name: "VJ Junior", photo: "https://media.newhitmovie.store/Interpreters/junior.jpg" },
];

const TMDB_GENRE_MAP = {
    28: "action",
    12: "action",
    16: "animation",
    35: "comedy",
    18: "drama",
    14: "fantasy",
    27: "horror",
    10749: "romance",
    878: "scifi"
};

const $ = id => document.getElementById(id);

const loginBox = $("login-box");
const panel = $("panel");
const loginForm = $("login-form");
const loginMessage = $("login-message");
const movieForm = $("movie-form");
const formTitle = $("form-title");
const formMessage = $("form-message");
const saveButton = $("save");
const cancelButton = $("cancel");
const adminList = $("admin-list");
const movieCount = $("movie-count");
const sliderCount = $("slider-count");
const listSearch = $("list-search");
const listFilter = $("list-filter");
const tmdbButton = $("tmdb-fill");
const tmdbStatus = $("tmdb-status");
const vjPresetsBox = $("vj-presets");
const typeSelect = $("f-type");
const hostingSelect = $("f-hosting");

// A Wistia Media ID: letters and numbers only (keep in sync with script.js).
const WISTIA_ID = /^[A-Za-z0-9]{6,20}$/;
const isWistia = () => hostingSelect.value === "wistia";
const isMega = () => hostingSelect.value === "mega";
const isFilesFm = () => hostingSelect.value === "filesfm";

function parseFilesFm(value) {
    let v = String(value || "").trim();
    const fromCode = v.match(/src\s*=\s*["']([^"']+)["']/i);
    if (v.includes("<") && fromCode) v = fromCode[1].trim();
    if (!v || /\s/.test(v) || v.length > 600) return null;
    try {
        const url = new URL(v);
        const host = url.hostname;
        if (url.protocol !== "https:" || url.username || url.password) return null;
        if (host !== "files.fm" && !host.endsWith(".files.fm")) return null;
        return url.href;
    } catch {
        return null;
    }
}
const FILESFM_ERROR = "paste the Files.fm player link (the src of the iframe code, on files.fm).";

const MEGA_ID = /^[A-Za-z0-9_-]{6,12}#[A-Za-z0-9_-]{20,64}$/; // keep in sync with script.js
function parseMega(value) {
    const v = String(value || "").trim();
    const patterns = [
        /^https:\/\/mega\.(?:nz|io)\/(?:file|embed)\/([A-Za-z0-9_-]{6,12})#([A-Za-z0-9_-]{20,64})$/,
        /^https:\/\/mega\.(?:nz|io)\/#!([A-Za-z0-9_-]{6,12})!([A-Za-z0-9_-]{20,64})$/,
        /^([A-Za-z0-9_-]{6,12})#([A-Za-z0-9_-]{20,64})$/
    ];
    for (const pattern of patterns) {
        const m = v.match(pattern);
        if (m) return m[1] + "#" + m[2];
    }
    return null;
}
const MEGA_ERROR = "paste a MEGA link to ONE video file (mega.nz/file/...), not a folder.";

function setWatch(item, value) {
    if (!value) return null;
    if (isWistia()) {
        if (!WISTIA_ID.test(value)) {
            return "the Wistia Media ID looks wrong (letters and numbers only, no spaces or links).";
        }
        item.wistiaId = value;
        return null;
    }
    if (isMega()) {
        const id = parseMega(value);
        if (!id) return MEGA_ERROR;
        item.megaId = id;
        return null;
    }
    if (isFilesFm()) {
        const link = parseFilesFm(value);
        if (!link) return FILESFM_ERROR;
        item.filesfmUrl = link;
        return null;
    }
    if (!isHttps(value)) return "links must start with https://";
    item.watchUrl = value;
    return null;
}

function updateHostingUI() {
    const wistia = isWistia();
    const mega = isMega();
    const filesfm = isFilesFm();
    const single = typeSelect.value === "movie";
    $("wistia-field").hidden = !(wistia && single);
    $("mega-field").hidden = !(mega && single);
    $("filesfm-field").hidden = !(filesfm && single);
    $("watch-field").hidden = wistia || mega || filesfm;
    for (const hint of document.querySelectorAll(".wistia-hint")) hint.hidden = !wistia;
    for (const hint of document.querySelectorAll(".mega-hint")) hint.hidden = !mega;
    for (const hint of document.querySelectorAll(".filesfm-hint")) hint.hidden = !filesfm;
}

const seasonsBox = $("seasons-box");
const seasonsList = $("seasons-list");
const partsBox = $("parts-box");
const partsText = $("f-parts");
const requestsList = $("requests-list");
const requestCount = $("req-count");

const TEXT_FIELDS = [
    "title", "genre", "releaseDate", "director", "cast",
    "description", "posterUrl", "watchUrl", "downloadUrl", "trailerUrl",
    "interpreter", "interpreterPhotoUrl", "wistiaId", "megaId", "filesfmUrl"
];
const BOOL_FIELDS = ["interpreted", "subtitled", "featured"];
const NUMBER_FIELDS = ["year", "rating", "runtime"];
const URL_FIELDS = ["posterUrl", "watchUrl", "downloadUrl", "trailerUrl", "interpreterPhotoUrl"];

let movies = [];
let editingId = null;
let editingAddedAt = 0;

function clearSiteCache() {
    try {
        localStorage.removeItem("nhm-movies-v1");
        localStorage.removeItem("nhm-movies-v2");
        localStorage.removeItem("nhm-movies-v3");
    } catch {
        // Ignore: storage may be blocked.
    }
}

/* ---------- Helpers ---------- */

function message(node, text, type) {
    node.textContent = text;
    node.className = "message" + (type ? " " + type : "");
}

function isHttps(value) {
    try {
        return new URL(value).protocol === "https:";
    } catch {
        return false;
    }
}

function renderVjPresets() {
    if (!VJ_PRESETS.length) {
        vjPresetsBox.hidden = true;
        return;
    }
    vjPresetsBox.hidden = false;
    const buttons = VJ_PRESETS.map(vj => {
        const btn = document.createElement("button");
        btn.type = "button";
        btn.className = "vj-chip";
        btn.textContent = vj.name;
        btn.addEventListener("click", () => {
            $("f-interpreted").checked = true;
            $("f-interpreter").value = vj.name;
            if (vj.photo) $("f-interpreterPhotoUrl").value = vj.photo;
        });
        return btn;
    });
    vjPresetsBox.replaceChildren(...buttons);
}

/* ---------- TMDB Auto-Fill ---------- */

async function autoFillFromTmdb() {
    const queryTitle = $("f-title").value.trim();
    if (!queryTitle) {
        message(tmdbStatus, "Type a movie or series title first.", "error");
        return;
    }
    if (!TMDB_API_KEY) {
        message(tmdbStatus, "Add your free TMDB_API_KEY at the top of admin.js to enable auto-fill.", "error");
        return;
    }

    const isTv = typeSelect.value === "series";
    const mediaType = isTv ? "tv" : "movie";
    tmdbButton.disabled = true;
    message(tmdbStatus, "Searching TMDB...", "");

    try {
        const searchRes = await fetch(
            `https://api.themoviedb.org/3/search/${mediaType}?api_key=${encodeURIComponent(TMDB_API_KEY)}&query=${encodeURIComponent(queryTitle)}`
        );
        const searchData = await searchRes.json();
        const top = searchData.results && searchData.results[0];
        if (!top) {
            message(tmdbStatus, "No match found on TMDB.", "error");
            return;
        }

        const [detailRes, creditsRes, videosRes] = await Promise.all([
            fetch(`https://api.themoviedb.org/3/${mediaType}/${top.id}?api_key=${encodeURIComponent(TMDB_API_KEY)}`),
            fetch(`https://api.themoviedb.org/3/${mediaType}/${top.id}/credits?api_key=${encodeURIComponent(TMDB_API_KEY)}`),
            fetch(`https://api.themoviedb.org/3/${mediaType}/${top.id}/videos?api_key=${encodeURIComponent(TMDB_API_KEY)}`)
        ]);
        const detail = await detailRes.json();
        const credits = await creditsRes.json();
        const videos = await videosRes.json();

        const dateStr = detail.release_date || detail.first_air_date || "";
        if (dateStr) {
            $("f-releaseDate").value = dateStr;
            const yr = Number(dateStr.slice(0, 4));
            if (yr) $("f-year").value = yr;
        }

        if (typeof detail.vote_average === "number" && detail.vote_average > 0) {
            $("f-rating").value = detail.vote_average.toFixed(1);
        }

        const runtime = isTv
            ? (Array.isArray(detail.episode_run_time) ? detail.episode_run_time[0] : null)
            : detail.runtime;
        if (runtime) $("f-runtime").value = runtime;

        if (detail.overview && !$("f-description").value.trim()) {
            $("f-description").value = detail.overview;
        }

        const genreIds = (detail.genres || []).map(g => g.id);
        const mappedGenre = genreIds.map(id => TMDB_GENRE_MAP[id]).find(Boolean);
        if (mappedGenre) $("f-genre").value = mappedGenre;

        if (Array.isArray(credits.cast) && credits.cast.length) {
            $("f-cast").value = credits.cast.slice(0, 5).map(c => c.name).join(", ");
        }

        if (isTv) {
            const creators = (detail.created_by || []).map(c => c.name).join(", ");
            if (creators) $("f-director").value = creators;
        } else {
            const director = (credits.crew || []).find(p => p.job === "Director");
            if (director) $("f-director").value = director.name;
        }

        const trailer = (videos.results || []).find(
            v => v.site === "YouTube" && (v.type === "Trailer" || v.type === "Teaser")
        );
        if (trailer && trailer.key && !$("f-trailerUrl").value.trim()) {
            $("f-trailerUrl").value = `https://www.youtube.com/watch?v=${trailer.key}`;
        }

        message(tmdbStatus, `Filled from TMDB: ${detail.title || detail.name || queryTitle}`, "ok");
    } catch (err) {
        console.error(err);
        message(tmdbStatus, "Could not fetch TMDB details. Check connection or API key.", "error");
    } finally {
        tmdbButton.disabled = false;
    }
}

tmdbButton.addEventListener("click", autoFillFromTmdb);

function updateTypeUI() {
    const series = typeSelect.value === "series";
    partsBox.hidden = typeSelect.value !== "parts";
    seasonsBox.hidden = !series;
    $("runtime-label").textContent = series ? "Episode length (minutes)" : "Runtime (minutes)";
    $("director-label").textContent = series ? "Creator" : "Director";
    const word = series ? "series" : "movie";
    formTitle.textContent = (editingId ? "Edit " : "Add a ") + word;
    saveButton.textContent = editingId ? "Save changes" : "Save " + word;
    updateHostingUI();
}

function episodesToText(list) {
    return (list || [])
        .map(e => [e.number, e.title || "", e.wistiaId || (e.megaId ? "https://mega.nz/file/" + e.megaId : "") || e.filesfmUrl || e.watchUrl || "", e.downloadUrl || ""].join(" | "))
        .join("\n");
}

function partsToText(list) {
    return (list || [])
        .map(p => [p.number, p.title || "", p.wistiaId || (p.megaId ? "https://mega.nz/file/" + p.megaId : "") || p.filesfmUrl || p.watchUrl || "", p.downloadUrl || ""].join(" | "))
        .join("\n");
}

function readParts() {
    const parts = [];
    const used = new Set();

    for (const line of partsText.value.split("\n")) {
        if (!line.trim()) continue;

        const [num, title, watch, download] = line.split("|").map(x => x.trim());
        const n = Number(num);

        if (!num || !Number.isInteger(n) || n < 1) {
            return { error: "Each part line must start with a part number (1, 2, 3...)." };
        }
        if (used.has(n)) return { error: "Part " + n + " is listed twice." };
        used.add(n);

        const part = { number: n };
        if (title) part.title = title;

        const watchError = setWatch(part, watch);
        if (watchError) return { error: "Part " + n + ": " + watchError };

        if (download) {
            if (!isHttps(download)) return { error: "Part " + n + ": the download link must start with https://" };
            part.downloadUrl = download;
        }
        parts.push(part);
    }

    if (!parts.length) return { error: "Add at least one part." };
    return { parts: parts.sort((a, b) => a.number - b.number) };
}

function addSeasonRow(season = {}) {
    const box = document.createElement("div");
    box.className = "season-box";
    box.innerHTML = `
        <h3>Season</h3>
        <div class="row">
            <label class="field"><span>Season number * (0 = specials)</span>
                <input class="s-number" type="number" min="0" step="1"></label>
            <label class="field"><span>Year</span>
                <input class="s-year" type="number" min="1900" max="2100"></label>
        </div>
        <label class="field"><span>Episodes, one per line: number | title | watch link | download link</span>
            <textarea class="s-episodes" placeholder="1 | Episode 1 | https://watch-link | https://download-link"></textarea></label>
        <button class="btn btn-danger s-remove" type="button">Remove season</button>`;

    const set = (cls, value) => {
        box.querySelector(cls).value = value ?? "";
    };
    set(".s-number", season.number ?? seasonsList.children.length + 1);
    set(".s-year", season.year);
    set(".s-episodes", episodesToText(season.episodeList));

    box.querySelector(".s-remove").addEventListener("click", () => box.remove());
    seasonsList.appendChild(box);
}

function readSeasons() {
    const seasons = [];
    const used = new Set();

    for (const box of seasonsList.children) {
        const get = cls => box.querySelector(cls).value.trim();
        const number = Number(get(".s-number"));

        if (get(".s-number") === "" || !Number.isInteger(number) || number < 0) {
            return { error: "Every season needs a season number." };
        }
        if (used.has(number)) return { error: "Season " + number + " is listed twice." };
        used.add(number);

        const season = { number };
        if (get(".s-year")) season.year = Number(get(".s-year"));

        const episodeList = [];
        const usedEpisodes = new Set();

        for (const line of get(".s-episodes").split("\n")) {
            if (!line.trim()) continue;

            const [num, title, watch, download] = line.split("|").map(part => part.trim());
            const n = Number(num);

            if (!num || !Number.isInteger(n) || n < 0) {
                return { error: "Season " + number + ": each line must start with an episode number." };
            }
            if (usedEpisodes.has(n)) {
                return { error: "Season " + number + ": episode " + n + " is listed twice." };
            }
            usedEpisodes.add(n);

            const episode = { number: n };
            if (title) episode.title = title;

            const watchError = setWatch(episode, watch);
            if (watchError) return { error: "Season " + number + ", episode " + n + ": " + watchError };

            if (download) {
                if (!isHttps(download)) {
                    return { error: "Season " + number + ", episode " + n + ": the download link must start with https://" };
                }
                episode.downloadUrl = download;
            }
            episodeList.push(episode);
        }

        season.episodeList = episodeList;
        seasons.push(season);
    }

    if (!seasons.length) return { error: "Add at least one season." };
    return { seasons: seasons.sort((a, b) => a.number - b.number) };
}

hostingSelect.addEventListener("change", updateHostingUI);

typeSelect.addEventListener("change", () => {
    if (typeSelect.value === "series" && !seasonsList.children.length) addSeasonRow();
    updateTypeUI();
});

$("add-season").addEventListener("click", () => addSeasonRow());

function readForm() {
    const data = {};

    for (const name of TEXT_FIELDS) {
        const value = $("f-" + name).value.trim();
        if (value) data[name] = value;
    }

    for (const name of NUMBER_FIELDS) {
        const raw = $("f-" + name).value;
        if (raw !== "") data[name] = Number(raw);
    }

    for (const name of BOOL_FIELDS) {
        data[name] = $("f-" + name).checked;
    }

    if (!data.interpreted) {
        delete data.interpreter;
        delete data.interpreterPhotoUrl;
    }

    return data;
}

function fillForm(movie) {
    typeSelect.value =
        movie.type === "series"
            ? "series"
            : Array.isArray(movie.parts) && movie.parts.length
              ? "parts"
              : "movie";
    hostingSelect.value = ["wistia", "mega", "filesfm"].includes(movie.hosting) ? movie.hosting : "r2";
    partsText.value = partsToText(movie.parts);
    seasonsList.replaceChildren();
    (movie.seasons || []).forEach(season => addSeasonRow(season));
    updateTypeUI();

    const genreSelect = $("f-genre");
    if (movie.genre && ![...genreSelect.options].some(o => o.value === movie.genre)) {
        genreSelect.append(new Option(movie.genre, movie.genre));
    }

    for (const name of [...TEXT_FIELDS, ...NUMBER_FIELDS]) {
        const value = movie[name];
        $("f-" + name).value = Array.isArray(value)
            ? value.join(", ")
            : value ?? "";
    }

    for (const name of BOOL_FIELDS) {
        $("f-" + name).checked = movie[name] === true;
    }
}

function resetForm() {
    movieForm.reset();
    seasonsList.replaceChildren();
    editingId = null;
    editingAddedAt = 0;
    message(tmdbStatus, "", "");
    updateTypeUI();
    cancelButton.hidden = true;
}

/* ---------- Login ---------- */

onAuthStateChanged(auth, user => {
    loginBox.hidden = !!user;
    panel.hidden = !user;

    if (user) {
        renderVjPresets();
        loadMovies();
        loadRequests();
    }
});

loginForm.addEventListener("submit", async event => {
    event.preventDefault();
    message(loginMessage, "Logging in...", "");

    try {
        await signInWithEmailAndPassword(
            auth,
            $("email").value.trim(),
            $("password").value
        );
        loginForm.reset();
        message(loginMessage, "", "");
    } catch (error) {
        console.error(error);
        message(
            loginMessage,
            "Could not log in. Check your email and password.",
            "error"
        );
    }
});

$("logout").addEventListener("click", () => signOut(auth));

/* ---------- List, Search, Filter & Quick Slider Toggle ---------- */

async function loadMovies() {
    adminList.replaceChildren(
        Object.assign(document.createElement("p"), {
            className: "status",
            textContent: "Loading..."
        })
    );

    try {
        const snapshot = await getDocs(collection(db, "movies"));
        movies = snapshot.docs
            .map(d => ({ ...d.data(), id: d.id }))
            .sort((a, b) => (a.title || "").localeCompare(b.title || ""));
        clearSiteCache();
        renderList();
    } catch (error) {
        console.error(error);
        adminList.textContent = "Could not load movies. Refresh and try again.";
    }
}

async function toggleSlider(movie, button) {
    const nextState = movie.featured !== true;
    button.disabled = true;
    try {
        await updateDoc(doc(db, "movies", movie.id), { featured: nextState });
        movie.featured = nextState;
        clearSiteCache();
        renderList();
    } catch (error) {
        console.error(error);
        button.disabled = false;
        message(formMessage, "Could not update slider state. Try again.", "error");
    }
}

function getFilteredAdminMovies() {
    const q = (listSearch.value || "").trim().toLowerCase();
    const filter = listFilter.value;

    return movies.filter(movie => {
        const title = (movie.title || "").toLowerCase();
        const vj = (movie.interpreter || "").toLowerCase();
        const matchesQuery = !q || title.includes(q) || vj.includes(q);
        if (!matchesQuery) return false;

        if (filter === "slider") return movie.featured === true;
        if (filter === "series") return movie.type === "series";
        if (filter === "interpreted") return movie.interpreted === true;
        return true;
    });
}

function renderList() {
    const inSliderCount = movies.filter(m => m.featured === true).length;
    sliderCount.textContent = `Slider: ${inSliderCount}/5`;

    const filtered = getFilteredAdminMovies();
    movieCount.textContent = `(${filtered.length}/${movies.length})`;

    if (!movies.length) {
        adminList.textContent = "No movies yet. Add your first one above.";
        return;
    }

    if (!filtered.length) {
        adminList.textContent = "No matching movies for your search or filter.";
        return;
    }

    const rows = filtered.map(movie => {
        const row = document.createElement("div");
        row.className = "admin-item";

        const info = document.createElement("div");
        const title = document.createElement("p");
        title.textContent = movie.title || "Untitled movie";

        if (movie.featured) {
            const badge = document.createElement("span");
            badge.className = "slider-badge";
            badge.textContent = "In slider";
            title.append(badge);
        }

        const sub = document.createElement("p");
        sub.className = "sub";
        const count = (movie.seasons || []).length;
        sub.textContent = [
            movie.type === "series" ? "Series, " + count + (count === 1 ? " season" : " seasons") : "",
            Array.isArray(movie.parts) && movie.parts.length ? movie.parts.length + " parts" : "",
            movie.year,
            movie.genre,
            movie.interpreted ? (movie.interpreter ? "Interpreted (" + movie.interpreter + ")" : "Interpreted") : "",
            movie.subtitled ? "Subtitles" : ""
        ].filter(Boolean).join(", ");
        info.append(title, sub);

        const actions = document.createElement("div");
        actions.className = "form-actions";

        const sliderBtn = document.createElement("button");
        sliderBtn.type = "button";
        sliderBtn.className = movie.featured ? "btn btn-sm btn-active" : "btn btn-secondary btn-sm";
        sliderBtn.textContent = movie.featured ? "On slider" : "+ Slider";
        sliderBtn.addEventListener("click", () => toggleSlider(movie, sliderBtn));

        const edit = document.createElement("button");
        edit.type = "button";
        edit.className = "btn btn-secondary btn-sm";
        edit.textContent = "Edit";
        edit.addEventListener("click", () => startEditing(movie));

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn btn-danger btn-sm";
        remove.textContent = "Delete";
        remove.addEventListener("click", () => deleteMovie(movie));

        actions.append(sliderBtn, edit, remove);
        row.append(info, actions);
        return row;
    });

    adminList.replaceChildren(...rows);
}

listSearch.addEventListener("input", renderList);
listFilter.addEventListener("change", renderList);

/* ---------- Visitor requests ---------- */

const REQUEST_LABELS = {
    request: "Movie request",
    report: "Problem report",
    other: "Other"
};

async function loadRequests() {
    requestsList.textContent = "Loading...";

    try {
        const snapshot = await getDocs(
            query(collection(db, "requests"), orderBy("createdAt", "desc"), limit(100))
        );
        renderRequests(snapshot.docs.map(d => ({ ...d.data(), id: d.id })));
    } catch (error) {
        console.error(error);
        requestCount.textContent = "";
        requestsList.textContent =
            error.code === "permission-denied"
                ? "This account cannot read requests. Check the requests rule and the admin email in Firestore Rules."
                : "Could not load requests. Try Refresh.";
    }
}

function renderRequests(items) {
    requestCount.textContent = items.length ? "(" + items.length + ")" : "";

    if (!items.length) {
        requestsList.textContent = "No requests yet.";
        return;
    }

    const rows = items.map(item => {
        const row = document.createElement("div");
        row.className = "admin-item";

        const info = document.createElement("div");
        info.style.flex = "1 1 220px";

        const head = document.createElement("p");
        const tag = document.createElement("span");
        const kind = REQUEST_LABELS[item.type] ? item.type : "other";
        tag.className = "req-tag " + kind;
        tag.textContent = REQUEST_LABELS[kind];
        const title = document.createElement("strong");
        title.textContent = item.title || "(no title)";
        head.append(tag, title);

        const sub = document.createElement("p");
        sub.className = "sub";
        const when = item.createdAt && item.createdAt.toDate ? item.createdAt.toDate() : null;
        sub.textContent = when ? when.toLocaleString() : "";

        info.append(head, sub);

        if (item.message) {
            const note = document.createElement("p");
            note.className = "req-msg";
            note.textContent = item.message;
            info.append(note);
        }

        const actions = document.createElement("div");
        actions.className = "form-actions";

        if (kind === "request") {
            const add = document.createElement("button");
            add.type = "button";
            add.className = "btn btn-secondary btn-sm";
            add.textContent = "Add this movie";
            add.addEventListener("click", () => {
                resetForm();
                $("f-title").value = item.title || "";
                message(formMessage, "Fill in the details, then press Save.", "ok");
                $("sec-form").scrollIntoView({ behavior: "smooth" });
            });
            actions.append(add);
        }

        const remove = document.createElement("button");
        remove.type = "button";
        remove.className = "btn btn-danger btn-sm";
        remove.textContent = "Done / Delete";
        remove.addEventListener("click", () => deleteRequest(item));
        actions.append(remove);

        row.append(info, actions);
        return row;
    });

    requestsList.replaceChildren(...rows);
}

async function deleteRequest(item) {
    if (!confirm('Delete the request "' + (item.title || "") + '"?')) return;

    try {
        await deleteDoc(doc(db, "requests", item.id));
        await loadRequests();
    } catch (error) {
        console.error(error);
        requestsList.textContent = "Could not delete. Try again.";
    }
}

$("req-refresh").addEventListener("click", loadRequests);

/* ---------- Add, edit, delete ---------- */

function startEditing(movie) {
    editingId = movie.id;
    editingAddedAt = Number(movie.addedAt) || 0;
    fillForm(movie);
    cancelButton.hidden = false;
    message(formMessage, "", "");
    $("sec-form").scrollIntoView({ behavior: "smooth", block: "start" });
}

cancelButton.addEventListener("click", () => {
    resetForm();
    message(formMessage, "", "");
});

movieForm.addEventListener("submit", async event => {
    event.preventDefault();

    const data = readForm();

    if (typeSelect.value === "series") {
        const result = readSeasons();
        if (result.error) {
            message(formMessage, result.error, "error");
            return;
        }
        data.type = "series";
        data.seasons = result.seasons;
    } else if (typeSelect.value === "parts") {
        const result = readParts();
        if (result.error) {
            message(formMessage, result.error, "error");
            return;
        }
        data.type = "movie";
        data.parts = result.parts;
    } else {
        data.type = "movie";
    }

    data.hosting = isWistia() ? "wistia" : isMega() ? "mega" : isFilesFm() ? "filesfm" : "r2";
    if (isWistia() || isMega() || isFilesFm()) delete data.watchUrl;

    if (isWistia() && typeSelect.value === "movie") {
        if (!data.wistiaId) {
            message(formMessage, "Enter the Wistia Media ID.", "error");
            return;
        }
        if (!WISTIA_ID.test(data.wistiaId)) {
            message(formMessage, "The Wistia Media ID looks wrong (letters and numbers only).", "error");
            return;
        }
    }
    if (isMega() && typeSelect.value === "movie") {
        const id = parseMega(data.megaId);
        if (!id) {
            message(formMessage, "MEGA: " + MEGA_ERROR, "error");
            return;
        }
        data.megaId = id;
    }
    if (isFilesFm() && typeSelect.value === "movie") {
        const link = parseFilesFm(data.filesfmUrl);
        if (!link) {
            message(formMessage, "Files.fm: " + FILESFM_ERROR, "error");
            return;
        }
        data.filesfmUrl = link;
    }
    if (!isWistia() || typeSelect.value !== "movie") delete data.wistiaId;
    if (!isMega() || typeSelect.value !== "movie") delete data.megaId;
    if (!isFilesFm() || typeSelect.value !== "movie") delete data.filesfmUrl;

    for (const name of URL_FIELDS) {
        if (data[name] && !isHttps(data[name])) {
            message(formMessage, "The " + name + " must start with https://", "error");
            return;
        }
    }

    if (!editingId || $("f-bump").checked) data.addedAt = Date.now();
    else if (editingAddedAt) data.addedAt = editingAddedAt;

    saveButton.disabled = true;
    message(formMessage, "Saving...", "");

    try {
        if (editingId) {
            await setDoc(doc(db, "movies", editingId), data);
            message(formMessage, "Changes saved.", "ok");
        } else {
            await addDoc(collection(db, "movies"), data);
            message(formMessage, "Movie added.", "ok");
        }

        resetForm();
        await loadMovies();
    } catch (error) {
        console.error(error);
        message(
            formMessage,
            error.code === "permission-denied"
                ? "This account is not allowed to change movies."
                : "Could not save. Check your connection and try again.",
            "error"
        );
    } finally {
        saveButton.disabled = false;
    }
});

async function deleteMovie(movie) {
    const ok = confirm(
        'Delete "' + (movie.title || "this movie") + '"? This cannot be undone.'
    );
    if (!ok) return;

    try {
        await deleteDoc(doc(db, "movies", movie.id));
        if (editingId === movie.id) resetForm();
        message(formMessage, "Movie deleted.", "ok");
        await loadMovies();
    } catch (error) {
        console.error(error);
        message(
            formMessage,
            error.code === "permission-denied"
                ? "This account is not allowed to change movies."
                : "Could not delete. Try again.",
            "error"
        );
    }
}
