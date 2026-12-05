// Admin page: the game host controls the game from their phone.
// Only Google accounts listed under /admins in the database can change anything (see database.rules.json).
import {
  adminFirebase,
  signInAdmin,
  finishAdminRedirect,
  signOutAdmin,
  describeError,
} from "./firebase.js?v=2";
import { CHARACTERS, imageFor } from "./characters.js?v=2";
import { DREJEBOG, LOBBY_STATE } from "./drejebog.js?v=2";
import { loadSounds, labelFor, MUSIC_GROUP } from "./sounds.js?v=2";
import {
  ref,
  get,
  set,
  update,
  remove,
  onValue,
  query,
  orderByChild,
  limitToLast,
  runTransaction,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const { auth, db } = adminFirebase();
const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const GAME_KEY = "tgcpg.adminGame";

let code = null;
let games = [];
let game = {};
let unsubscribe = null;

start();

async function start() {
  await finishAdminRedirect();
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) return renderLogin();

  let isAdmin = false;
  try {
    isAdmin = (await get(ref(db, `admins/${user.uid}`))).exists();
  } catch {
    isAdmin = false;
  }
  if (!isAdmin) return renderNotAdmin(user);

  try {
    games = await loadGames();
  } catch (err) {
    return renderMessage("Kan ikke hente spil", describeError(err));
  }
  if (!games.length) {
    return renderMessage(
      "Intet spil endnu",
      "Åbn storskærmen på /screen. Den opretter et spil, som du så kan styre herfra.",
      '<button class="primary" data-action="reload">Tjek igen</button>',
    );
  }
  const saved = read(GAME_KEY);
  renderSkeleton();
  openGame(games.some((g) => g.code === saved) ? saved : games[0].code);
}

// ---------- Login ----------

function renderLogin(message = "") {
  renderMessage(
    "Admin",
    "Log ind med den Google-konto, der må styre spillet.",
    `<button class="primary" data-action="login">Log ind med Google</button>
     ${message ? `<p class="form-error">${message}</p>` : ""}`,
  );
}

function renderNotAdmin(user) {
  renderMessage(
    "Ikke admin endnu",
    `Du er logget ind som ${escape(user.email || "ukendt")}, men kontoen har ikke adgang til at styre spillet.`,
    `<p class="small">Bruger-id: <code>${user.uid}</code></p>
     <button class="secondary" data-action="logout">Log ud</button>`,
  );
}

function renderMessage(title, text, extra = "") {
  app.className = "join admin";
  app.innerHTML = `
    <p class="game-name">The Great Christmas Party Game</p>
    <h1>${title}</h1>
    <p class="lede">${text}</p>
    ${extra}`;
}

// ---------- Games ----------

async function loadGames() {
  const snap = await get(query(ref(db, "games"), orderByChild("meta/createdAt"), limitToLast(8)));
  const list = [];
  snap.forEach((child) => {
    const val = child.val() || {};
    if (!val.meta) return;
    list.push({
      code: child.key,
      createdAt: val.meta.createdAt || 0,
      players: Object.keys(val.players || {}).length,
    });
  });
  return list.sort((a, b) => b.createdAt - a.createdAt);
}

function openGame(newCode) {
  code = newCode;
  write(GAME_KEY, code);
  unsubscribe?.();
  unsubscribe = onValue(
    ref(db, `games/${code}`),
    (snap) => {
      game = snap.val() || {};
      renderGameBar();
      renderControls();
      renderPlayers();
      renderMusic();
    },
    (err) => toast(describeError(err)),
  );
}

// ---------- Dashboard ----------

function renderSkeleton() {
  app.className = "admin-page";
  app.innerHTML = `
    <header class="admin-head">
      <p class="game-name">The Great Christmas Party Game</p>
      <div id="game-bar"></div>
    </header>
    <section class="panel" id="controls" aria-label="Styring"></section>
    <section class="panel" aria-labelledby="players-h">
      <h2 id="players-h">Spillere</h2>
      <ul class="player-list" id="players"></ul>
    </section>
    <section class="panel" aria-labelledby="sounds-h">
      <h2 id="sounds-h">Lyde</h2>
      <div id="sounds"><p class="small">Henter lyde …</p></div>
    </section>
    <section class="panel" aria-labelledby="music-h">
      <h2 id="music-h">Baggrundsmusik</h2>
      <div id="music"></div>
    </section>
    <footer class="admin-foot">
      <button class="text-button" data-action="logout">Log ud (${escape(auth.currentUser?.email || "")})</button>
    </footer>`;
  renderSounds();
}

function state() {
  return { ...LOBBY_STATE, ...(game.state || {}) };
}

function renderGameBar() {
  const options = games
    .map((g) => `<option value="${g.code}" ${g.code === code ? "selected" : ""}>Spil ${g.code}</option>`)
    .join("");
  document.getElementById("game-bar").innerHTML = `
    <label class="game-picker">
      <span class="visually-hidden">Vælg spil</span>
      <select data-change="game">${options}</select>
    </label>`;
}

function renderControls() {
  const s = state();
  const joined = Object.keys(game.players || {}).length;
  const el = document.getElementById("controls");

  if (s.phase === "lobby") {
    el.innerHTML = `
      <p class="phase">I lobbyen</p>
      <p class="phase-detail">${joined} af ${CHARACTERS.length} er med.</p>
      <button class="primary big" data-action="start" ${joined ? "" : "disabled"}>Start spillet</button>
      ${joined ? "" : '<p class="small">Knappen virker, når mindst én er med.</p>'}`;
    return;
  }

  const step = DREJEBOG[s.step] || DREJEBOG[0];
  const next = DREJEBOG[s.step + 1];
  const last = s.step >= DREJEBOG.length - 1;
  el.innerHTML = `
    <p class="phase">${s.paused ? "Pause" : "Spillet kører"}</p>
    <p class="phase-detail">Del ${s.step + 1} af ${DREJEBOG.length}: <strong>${escape(step.title)}</strong></p>
    <div class="control-grid">
      <button class="secondary" data-action="back" ${s.step === 0 ? "disabled" : ""}>Tilbage</button>
      <button class="primary" data-action="next" ${last ? "disabled" : ""}>Næste</button>
      <button class="toggle ${s.paused ? "on" : ""}" data-action="pause" aria-pressed="${s.paused}">
        ${s.paused ? "Fortsæt" : "Pause"}</button>
      <button class="toggle ${s.showScores ? "on" : ""}" data-action="scores" aria-pressed="${s.showScores}">
        ${s.showScores ? "Skjul stillingen" : "Vis stillingen"}</button>
      ${
        step.answer
          ? `<button class="toggle wide ${s.reveal ? "on" : ""}" data-action="reveal" aria-pressed="${s.reveal}">
               ${s.reveal ? "Skjul svaret" : "Vis svaret"}</button>`
          : ""
      }
    </div>
    <p class="peek">${next ? `Næste: <strong>${escape(next.title)}</strong>` : "Det her er sidste del."}</p>
    ${step.answer ? `<p class="peek">Svaret er: <strong>${escape(step.answer)}</strong></p>` : ""}
    <button class="text-button" data-action="lobby">Tilbage til lobbyen</button>`;
}

function renderPlayers() {
  const players = game.players || {};
  const presence = game.presence || {};
  const scores = game.scores || {};
  document.getElementById("players").innerHTML = CHARACTERS.map((c) => {
    const isIn = Boolean(players[c.id]);
    const online = Boolean(presence[c.id]);
    const points = scores[c.id] || 0;
    if (!isIn) {
      return `
        <li class="player out">
          <img src="${imageFor(c.id)}" alt="">
          <span class="player-name">${c.name}</span>
          <span class="small">Ikke med</span>
        </li>`;
    }
    return `
      <li class="player">
        <img src="${imageFor(c.id)}" alt="">
        <span class="player-name">${c.name}
          <span class="dot ${online ? "online" : ""}" title="${online ? "Forbundet" : "Ikke forbundet"}"></span>
          <span class="visually-hidden">${online ? "forbundet" : "ikke forbundet"}</span>
        </span>
        <span class="points" aria-label="${points} point">${points}</span>
        <span class="point-buttons">
          <button data-action="points" data-id="${c.id}" data-delta="-1" aria-label="Træk et point fra ${c.name}">−1</button>
          <button data-action="points" data-id="${c.id}" data-delta="1" aria-label="Giv ${c.name} et point">+1</button>
          <button data-action="points" data-id="${c.id}" data-delta="5" aria-label="Giv ${c.name} fem point">+5</button>
        </span>
        <button class="kick" data-action="kick" data-id="${c.id}" aria-label="Fjern ${c.name} fra spillet">Fjern</button>
      </li>`;
  }).join("");
}

async function renderSounds() {
  const sounds = await loadSounds();
  const groups = Object.keys(sounds).filter((g) => g !== MUSIC_GROUP);
  const el = document.getElementById("sounds");
  if (!groups.length) {
    el.innerHTML = '<p class="small">Ingen lyde endnu. Læg lydfiler i public/audio/&lt;navn&gt;/ og deploy.</p>';
    return;
  }
  el.innerHTML = groups
    .map((g) => {
      const character = CHARACTERS.find((c) => c.id === g);
      return `
        <div class="sound-group">
          <h3>${character ? character.name : escape(capitalize(g))}</h3>
          <div class="sound-buttons">
            ${sounds[g]
              .map((f) => `<button data-action="sound" data-path="${escape(`${g}/${f}`)}">${escape(labelFor(f))}</button>`)
              .join("")}
          </div>
        </div>`;
    })
    .join("");
}

async function renderMusic() {
  const sounds = await loadSounds();
  const tracks = sounds[MUSIC_GROUP] || [];
  const playing = game.music?.path || null;
  const el = document.getElementById("music");
  if (!tracks.length) {
    el.innerHTML = '<p class="small">Ingen musik endnu. Læg mp3-filer i public/audio/musik/ og deploy.</p>';
    return;
  }
  el.innerHTML = `
    <div class="sound-buttons">
      ${tracks
        .map((f) => {
          const path = `${MUSIC_GROUP}/${f}`;
          return `<button class="${path === playing ? "on" : ""}" data-action="music" data-path="${escape(path)}"
            aria-pressed="${path === playing}">${escape(labelFor(f))}</button>`;
        })
        .join("")}
    </div>
    <button class="secondary" data-action="music-stop" ${playing ? "" : "disabled"}>Stop musikken</button>`;
}

// ---------- Actions ----------

app.addEventListener("click", async (e) => {
  const btn = e.target.closest("[data-action]");
  if (!btn || btn.disabled) return;
  const { action, id, path } = btn.dataset;
  try {
    await act(action, { id, path, delta: Number(btn.dataset.delta) });
  } catch (err) {
    toast(describeError(err));
  }
});

app.addEventListener("change", (e) => {
  if (e.target.matches('[data-change="game"]')) openGame(e.target.value);
});

async function act(action, { id, path, delta }) {
  const s = state();
  const stateRef = ref(db, `games/${code}/state`);
  switch (action) {
    case "login":
      try {
        await signInAdmin();
        location.reload();
      } catch (err) {
        renderLogin(describeError(err));
      }
      return;
    case "logout":
      await signOutAdmin();
      return location.reload();
    case "reload":
      return location.reload();
    case "start":
      return set(stateRef, { ...LOBBY_STATE, phase: "playing" });
    case "next":
      return update(stateRef, { step: Math.min(s.step + 1, DREJEBOG.length - 1), reveal: false, showScores: false });
    case "back":
      return update(stateRef, { step: Math.max(s.step - 1, 0), reveal: false, showScores: false });
    case "pause":
      return update(stateRef, { paused: !s.paused });
    case "reveal":
      return update(stateRef, { reveal: !s.reveal });
    case "scores":
      return update(stateRef, { showScores: !s.showScores });
    case "lobby":
      if (!confirm("Gå tilbage til lobbyen? Pointene bliver ikke slettet.")) return;
      return set(stateRef, LOBBY_STATE);
    case "points":
      return runTransaction(ref(db, `games/${code}/scores/${id}`), (v) => (v || 0) + delta);
    case "kick": {
      const name = CHARACTERS.find((c) => c.id === id)?.name;
      if (!confirm(`Fjern ${name} fra spillet? Karakteren bliver ledig igen.`)) return;
      await remove(ref(db, `games/${code}/presence/${id}`));
      return remove(ref(db, `games/${code}/players/${id}`));
    }
    case "sound":
      flash(path);
      return set(ref(db, `games/${code}/sound`), { path, id: Date.now() });
    case "music":
      return set(ref(db, `games/${code}/music`), { path });
    case "music-stop":
      return remove(ref(db, `games/${code}/music`));
  }
}

// ---------- helpers ----------

function flash(path) {
  const btn = app.querySelector(`[data-action="sound"][data-path="${CSS.escape(path)}"]`);
  btn?.classList.remove("sent");
  void btn?.offsetWidth;
  btn?.classList.add("sent");
}

function capitalize(s) {
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function escape(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function read(key) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key, value) {
  try {
    localStorage.setItem(key, value);
  } catch {
    /* not remembered */
  }
}

let toastTimer;
function toast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 4000);
}
