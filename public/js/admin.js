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
import { ICONS, teamList, playingTeams, nextFreeTeamId, nameOf, formatLabel, TEAM_IDS } from "./teams.js?v=2";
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
let newTeamIcon = ICONS[0];
let newTeamMax = 2;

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
    <div class="stack">${extra}</div>`;
}

// ---------- Games ----------

async function loadGames() {
  const snap = await get(query(ref(db, "games"), orderByChild("meta/createdAt"), limitToLast(30)));
  const list = [];
  snap.forEach((child) => {
    const val = child.val() || {};
    if (val.meta) {
      list.push({
        code: child.key,
        createdAt: val.meta.createdAt || 0,
        players: Object.keys(val.players || {}).length,
      });
    }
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
      renderGameList();
      renderControls();
      renderTeams();
      renderTeamForm();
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
    <section class="panel" aria-labelledby="game-h">
      <h2 id="game-h">Spillet</h2>
      <div id="controls"></div>
    </section>
    <section class="panel" aria-labelledby="teams-h">
      <h2 id="teams-h">Hold</h2>
      <div id="teams"></div>
      <form class="team-form" id="team-form" hidden></form>
    </section>
    <section class="panel" aria-labelledby="sounds-h">
      <h2 id="sounds-h">Lyde</h2>
      <div id="sounds"><p class="small">Henter lyde …</p></div>
    </section>
    <section class="panel" aria-labelledby="music-h">
      <h2 id="music-h">Baggrundsmusik</h2>
      <div id="music"></div>
    </section>
    <section class="panel" aria-labelledby="games-h">
      <h2 id="games-h">Alle spil</h2>
      <ul class="game-list" id="game-list"></ul>
    </section>
    <footer class="admin-foot">
      <button class="text-button" data-action="logout">Log ud (${escape(auth.currentUser?.email || "")})</button>
    </footer>`;
  buildTeamForm();
  renderSounds();
}

function state() {
  return { ...LOBBY_STATE, ...(game.state || {}) };
}

function joinedPlayers() {
  return CHARACTERS.filter((c) => game.players?.[c.id]);
}

function teams() {
  return teamList(game.teams, game.teamOf, game.players);
}

function playersWithoutTeam() {
  const t = teams();
  return joinedPlayers().filter((c) => !t.some((team) => team.members.includes(c.id)));
}

function renderGameList() {
  const fmt = new Intl.DateTimeFormat("da-DK", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
  document.getElementById("game-list").innerHTML = games
    .map(
      (g) => `
      <li class="game-row${g.code === code ? " current" : ""}">
        <span class="game-row-code">${g.code}</span>
        <span class="game-row-meta">${g.createdAt ? `${fmt.format(new Date(g.createdAt))}, ` : ""}${g.players} ${
          g.players === 1 ? "spiller" : "spillere"
        }${g.code === code ? " (vises nu)" : ""}</span>
        <button class="text-button danger" data-action="delete-game" data-id="${g.code}"
          aria-label="Slet spil ${g.code}">Slet</button>
      </li>`,
    )
    .join("");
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
  const joined = joinedPlayers().length;
  const el = document.getElementById("controls");

  if (s.phase === "lobby") {
    const created = teams();
    const missing = playersWithoutTeam();
    const blocked = !joined || (created.length > 0 && missing.length > 0);
    let hint = "";
    if (!joined) hint = "Knappen virker, når mindst én er med.";
    else if (!created.length) hint = "Uden hold spiller alle mod alle.";
    else if (missing.length) hint = `${namesListOf(missing)} mangler et hold.`;
    const format = formatLabel(created.filter((t) => t.members.length));
    el.innerHTML = `
      <div class="status-block">
        <p class="phase">I lobbyen</p>
        <p class="phase-detail">${joined} af ${CHARACTERS.length} er med${format ? `. Der spilles ${format}` : ""}.</p>
      </div>
      <button class="primary big" data-action="start" ${blocked ? "disabled" : ""}>Start spillet</button>
      ${hint ? `<p class="small">${hint}</p>` : ""}`;
    return;
  }

  const step = DREJEBOG[s.step] || DREJEBOG[0];
  const next = DREJEBOG[s.step + 1];
  const last = s.step >= DREJEBOG.length - 1;
  el.innerHTML = `
    <div class="status-block">
      <p class="phase">${s.paused ? "Pause" : "Spillet kører"}</p>
      <p class="phase-detail">Del ${s.step + 1} af ${DREJEBOG.length}: <strong>${escape(step.title)}</strong></p>
    </div>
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
    <dl class="peek">
      <div><dt>Næste</dt><dd>${next ? escape(next.title) : "Det her er sidste del"}</dd></div>
      ${step.answer ? `<div><dt>Svar</dt><dd>${escape(step.answer)}</dd></div>` : ""}
    </dl>
    <div class="text-actions">
      <button class="text-button" data-action="lobby">Tilbage til lobbyen</button>
      <button class="text-button" data-action="new-game">Nyt spil med samme spillere</button>
    </div>`;
}

function namesListOf(chars) {
  const names = chars.map((c) => c.name);
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} og ${names.at(-1)}` : names[0];
}

// ---------- Teams ----------

function renderTeams() {
  const el = document.getElementById("teams");
  const s = state();
  const presence = game.presence || {};
  const created = teams();

  const memberRow = (id, team, editable) => {
    const online = Boolean(presence[id]);
    return `
      <li class="member">
        <img src="${imageFor(id)}" alt="">
        <span class="member-name">${nameOf(id)}
          <span class="dot ${online ? "online" : ""}" title="${online ? "Forbundet" : "Ikke forbundet"}"></span>
          <span class="visually-hidden">${online ? "forbundet" : "ikke forbundet"}</span>
        </span>
        ${editable ? moveSelect(id, team?.id || "", created) : ""}
        <button class="kick" data-action="kick" data-id="${id}" aria-label="Fjern ${nameOf(id)} fra spillet">Fjern</button>
      </li>`;
  };

  if (s.phase !== "lobby") {
    const scores = game.scores || {};
    el.innerHTML = playingTeams(game.teams, game.teamOf, game.players)
      .map((t) => {
        const points = scores[t.id] || 0;
        const label = teamLabel(t);
        return `
          <article class="team-card" style="--team:${t.color}">
            <header class="team-head">
              <h3>${label}</h3>
              <span class="points" aria-label="${points} point">${points}</span>
            </header>
            <div class="point-buttons">
              <button data-action="team-points" data-id="${t.id}" data-delta="-1" aria-label="Træk et point fra ${t.name}">−1</button>
              <button data-action="team-points" data-id="${t.id}" data-delta="1" aria-label="Giv ${t.name} et point">+1</button>
              <button data-action="team-points" data-id="${t.id}" data-delta="5" aria-label="Giv ${t.name} fem point">+5</button>
            </div>
            <ul class="member-list">${t.members.map((id) => memberRow(id, t, false)).join("")}</ul>
          </article>`;
      })
      .join("");
    return;
  }

  const missing = playersWithoutTeam();
  el.innerHTML = `
    ${
      created.length
        ? ""
        : '<p class="small">Ingen hold endnu. Opret holdene herunder, så kan spillerne vælge et hold på deres telefon.</p>'
    }
    ${created
      .map(
        (t) => `
        <article class="team-card" style="--team:${t.color}">
          <header class="team-head">
            <h3>${teamLabel(t)}</h3>
            <span class="count">${t.members.length} af ${t.max}</span>
          </header>
          ${
            t.members.length
              ? `<ul class="member-list">${t.members.map((id) => memberRow(id, t, true)).join("")}</ul>`
              : '<p class="small">Ingen har valgt holdet endnu.</p>'
          }
          <footer class="team-foot">
            <span class="stepper" role="group" aria-label="Pladser på ${escape(t.name)}">
              <span class="stepper-label">Pladser</span>
              <button data-action="max" data-id="${t.id}" data-delta="-1" aria-label="Færre pladser"
                ${t.max <= Math.max(1, t.members.length) ? "disabled" : ""}>−</button>
              <span class="stepper-value">${t.max}</span>
              <button data-action="max" data-id="${t.id}" data-delta="1" aria-label="Flere pladser"
                ${t.max >= CHARACTERS.length ? "disabled" : ""}>+</button>
            </span>
            <button class="text-button danger" data-action="delete-team" data-id="${t.id}">Slet hold</button>
          </footer>
        </article>`,
      )
      .join("")}
    ${
      missing.length
        ? `<article class="team-card no-team">
             <header class="team-head"><h3>Uden hold</h3></header>
             <ul class="member-list">${missing.map((c) => memberRow(c.id, null, created.length > 0)).join("")}</ul>
           </article>`
        : ""
    }`;
}

function teamLabel(t) {
  return `${t.icon ? `<span class="team-icon" aria-hidden="true">${t.icon}</span>` : ""}${escape(t.name)}`;
}

// A dropdown to move a player to another team. Full teams can't be picked.
function moveSelect(id, current, created) {
  const opts = created
    .map((t) => {
      const full = t.members.length >= t.max && t.id !== current;
      return `<option value="${t.id}" ${t.id === current ? "selected" : ""} ${full ? "disabled" : ""}>
        ${t.icon} ${escape(t.name)}${full ? " (fuldt)" : ""}</option>`;
    })
    .join("");
  return `
    <label class="move">
      <span class="visually-hidden">Hold for ${nameOf(id)}</span>
      <select data-change="move" data-id="${id}">
        <option value="" ${current ? "" : "selected"}>Uden hold</option>
        ${opts}
      </select>
    </label>`;
}

// The "create team" form is built once, so typing isn't lost when the game updates.
function buildTeamForm() {
  const form = document.getElementById("team-form");
  form.innerHTML = `
    <h3>Opret hold</h3>
    <label class="field">
      <span class="field-label">Navn</span>
      <input name="name" maxlength="24" autocomplete="off" required placeholder="Fx Nisserne">
    </label>
    <fieldset class="field">
      <legend class="field-label">Ikon</legend>
      <div class="icon-picker">
        ${ICONS.map(
          (icon, i) => `
          <label class="icon-option">
            <input type="radio" name="icon" value="${icon}" ${i === 0 ? "checked" : ""}>
            <span aria-hidden="true">${icon}</span>
          </label>`,
        ).join("")}
      </div>
    </fieldset>
    <div class="field">
      <span class="field-label" id="max-label">Pladser</span>
      <span class="stepper" role="group" aria-labelledby="max-label">
        <button type="button" data-form-max="-1" aria-label="Færre pladser">−</button>
        <span class="stepper-value" id="new-max">${newTeamMax}</span>
        <button type="button" data-form-max="1" aria-label="Flere pladser">+</button>
      </span>
    </div>
    <button class="primary" type="submit">Opret hold</button>`;

  form.addEventListener("click", (e) => {
    const btn = e.target.closest("[data-form-max]");
    if (!btn) return;
    newTeamMax = Math.min(CHARACTERS.length, Math.max(1, newTeamMax + Number(btn.dataset.formMax)));
    form.querySelector("#new-max").textContent = newTeamMax;
  });
  form.addEventListener("change", (e) => {
    if (e.target.name === "icon") newTeamIcon = e.target.value;
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = form.elements.name.value.trim();
    if (!name) return form.elements.name.focus();
    const id = nextFreeTeamId(game.teams);
    if (!id) return toast("Der kan højst være seks hold.");
    try {
      await set(ref(db, `games/${code}/teams/${id}`), { name, icon: newTeamIcon, max: newTeamMax });
      form.elements.name.value = "";
      toast(`${name} er oprettet.`, "ok");
    } catch (err) {
      toast(describeError(err));
    }
  });
}

function renderTeamForm() {
  const form = document.getElementById("team-form");
  const full = !nextFreeTeamId(game.teams);
  form.hidden = state().phase !== "lobby" || full;
}

// ---------- Sounds ----------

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

app.addEventListener("change", async (e) => {
  if (e.target.matches('[data-change="game"]')) return openGame(e.target.value);
  if (e.target.matches('[data-change="move"]')) {
    const id = e.target.dataset.id;
    const to = e.target.value;
    try {
      if (to) await set(ref(db, `games/${code}/teamOf/${id}`), to);
      else await remove(ref(db, `games/${code}/teamOf/${id}`));
    } catch (err) {
      toast(describeError(err));
    }
  }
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
    case "start": {
      // No teams with players: everyone plays for themselves, one team each.
      if (!teams().some((t) => t.members.length)) {
        const changes = { teams: null, teamOf: null };
        joinedPlayers().forEach((c, i) => {
          changes[`teams/${TEAM_IDS[i]}`] = { name: c.name, icon: "", max: 1 };
          changes[`teamOf/${c.id}`] = TEAM_IDS[i];
        });
        delete changes.teams;
        delete changes.teamOf;
        await update(ref(db, `games/${code}`), changes);
      }
      return set(stateRef, { ...LOBBY_STATE, phase: "playing" });
    }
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
      if (!confirm("Gå tilbage til lobbyen? Holdene og pointene bliver ikke slettet.")) return;
      return set(stateRef, LOBBY_STATE);
    case "new-game":
      if (!confirm("Start et nyt spil med de samme spillere? Holdene og pointene nulstilles.")) return;
      return update(ref(db, `games/${code}`), { state: LOBBY_STATE, teams: null, teamOf: null, scores: null });
    case "team-points":
      return runTransaction(ref(db, `games/${code}/scores/${id}`), (v) => (v || 0) + delta);
    case "max": {
      const t = teams().find((x) => x.id === id);
      const max = Math.min(CHARACTERS.length, Math.max(Math.max(1, t.members.length), t.max + delta));
      return set(ref(db, `games/${code}/teams/${id}/max`), max);
    }
    case "delete-team": {
      const t = teams().find((x) => x.id === id);
      if (!confirm(`Slet ${t.name}?${t.members.length ? " Spillerne på holdet skal vælge et nyt." : ""}`)) return;
      const changes = { [`teams/${id}`]: null };
      for (const [c, team] of Object.entries(game.teamOf || {})) if (team === id) changes[`teamOf/${c}`] = null;
      return update(ref(db, `games/${code}`), changes);
    }
    case "kick": {
      if (!confirm(`Fjern ${nameOf(id)} fra spillet? Karakteren bliver ledig igen.`)) return;
      await remove(ref(db, `games/${code}/teamOf/${id}`));
      await remove(ref(db, `games/${code}/presence/${id}`));
      return remove(ref(db, `games/${code}/players/${id}`));
    }
    case "delete-game": {
      const g = games.find((x) => x.code === id);
      const who = g?.players ? ` ${g.players} ${g.players === 1 ? "spiller" : "spillere"} er med i det.` : "";
      if (!confirm(`Slet spil ${id}? Det kan ikke fortrydes.${who}`)) return;
      await remove(ref(db, `games/${id}`));
      games = games.filter((x) => x.code !== id);
      if (!games.length) return location.reload();
      if (id === code) return openGame(games[0].code);
      return renderGameList();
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
function toast(message, kind = "error") {
  toastEl.textContent = message;
  toastEl.dataset.kind = kind;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 4000);
}
