// Phone page: enter the game code, pick one of the six characters, then join a team.
import { db, signIn, describeError } from "./firebase.js?v=2";
import { CHARACTERS, imageFor } from "./characters.js?v=2";
import { LOBBY_STATE } from "./drejebog.js?v=2";
import { teamList, playingTeams, namesList } from "./teams.js?v=2";
import {
  ref,
  get,
  onValue,
  onDisconnect,
  set,
  remove,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const CODE_KEY = "tgcpg.gameCode";

let uid = null;
let code = null;
let game = {};
let busy = false;
let listeners = [];
let presenceFor = null;

start();

async function start() {
  try {
    uid = (await signIn()).uid;
  } catch (err) {
    return showError(describeError(err));
  }
  // Coming back after a reload: go straight back into the same game.
  const saved = readSavedCode();
  if (saved && (await gameExists(saved))) enterGame(saved);
  else renderCodeEntry();
}

// ---------- Step 1: game code ----------

function renderCodeEntry(message = "", value = "") {
  app.className = "join";
  app.innerHTML = `
    <header class="page-head">
      <p class="game-name">The Great Christmas Party Game</p>
      <h1>Skriv spilkoden</h1>
      <p class="lede">Koden står på storskærmen.</p>
    </header>
    <form class="code-form" novalidate>
      <label class="visually-hidden" for="code">Spilkode</label>
      <input id="code" class="code-input" inputmode="numeric" pattern="[0-9]*" maxlength="4"
        autocomplete="off" placeholder="0000" aria-describedby="code-error" value="${value}">
      <p id="code-error" class="form-error" ${message ? "" : "hidden"}>${message}</p>
      <button class="primary" type="submit">Gå ind i spillet</button>
    </form>`;
  const form = app.querySelector("form");
  const input = app.querySelector("#code");
  input.addEventListener("input", () => {
    input.value = input.value.replace(/\D/g, "").slice(0, 4);
  });
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const entered = input.value.trim();
    if (!/^\d{4}$/.test(entered)) return renderCodeEntry("Koden er fire cifre.", entered);
    const button = form.querySelector("button");
    button.disabled = true;
    button.textContent = "Finder spillet …";
    try {
      if (await gameExists(entered)) enterGame(entered);
      else renderCodeEntry(`Der findes intet spil med koden ${entered}. Tjek koden på storskærmen.`, entered);
    } catch (err) {
      renderCodeEntry(describeError(err), entered);
    }
  });
  input.focus();
}

async function gameExists(value) {
  const snap = await get(ref(db, `games/${value}/meta`));
  return snap.exists();
}

function enterGame(value) {
  code = value;
  saveCode(value);
  listeners.forEach((off) => off());
  listeners = [
    onValue(
      ref(db, `games/${code}`),
      (snap) => {
        game = snap.val() || {};
        // The admin deleted the game.
        if (!game.meta) return leaveGame("Spillet er slut. Skriv koden fra storskærmen for at komme med igen.");
        render();
      },
      (err) => showError(describeError(err)),
    ),
  ];
}

function leaveGame(message = "") {
  listeners.forEach((off) => off());
  listeners = [];
  code = null;
  game = {};
  presenceFor = null;
  saveCode(null);
  renderCodeEntry(message);
}

// ---------- Step 2 and 3: character and team ----------

const players = () => game.players || {};
const gameState = () => ({ ...LOBBY_STATE, ...(game.state || {}) });

function mine() {
  return CHARACTERS.find((c) => players()[c.id]?.uid === uid);
}

function render() {
  const me = mine();
  trackPresence(me);
  if (me) renderChosen(me);
  else renderPicker();
}

// Tell the admin this phone is connected. Firebase removes the mark by itself when the phone
// goes offline (closed, locked or out of signal).
function trackPresence(me) {
  const id = me?.id || null;
  if (id === presenceFor) return;
  presenceFor = id;
  if (!id) return;
  const presenceRef = ref(db, `games/${code}/presence/${id}`);
  onDisconnect(presenceRef)
    .remove()
    .then(() => set(presenceRef, true))
    .catch(() => {});
}

function renderPicker() {
  const free = CHARACTERS.filter((c) => !players()[c.id]).length;
  app.className = "join";
  app.innerHTML = `
    <header class="page-head">
      <p class="game-name">Spil ${code}</p>
      <h1>Vælg din karakter</h1>
      <p class="lede">${
        free === 0
          ? "Alle seks karakterer er taget, så spillet er fuldt."
          : "Tryk på den, du vil spille som. Hver karakter kan kun vælges af én."
      }</p>
    </header>
    <div class="roster">
      ${CHARACTERS.map((c) => {
        const taken = Boolean(players()[c.id]);
        return `
          <button class="card${taken ? " taken" : ""}" data-id="${c.id}" ${taken ? "disabled" : ""}
            aria-label="${taken ? `${c.name} er taget` : `Vælg ${c.name}`}">
            <img src="${imageFor(c.id)}" alt="">
            <span class="tag">${c.name}</span>
            ${taken ? '<span class="stamp">Taget</span>' : ""}
          </button>`;
      }).join("")}
    </div>
    <button class="text-button" id="other-code">Brug en anden spilkode</button>`;
  app.querySelectorAll(".card:not(.taken)").forEach((btn) =>
    btn.addEventListener("click", () => claim(btn.dataset.id)),
  );
  app.querySelector("#other-code").addEventListener("click", () => leaveGame());
}

function renderChosen(me) {
  const s = gameState();
  const teams = teamList(game.teams, game.teamOf, players());
  const myTeam = teams.find((t) => t.members.includes(me.id));
  const inLobby = s.phase === "lobby";

  app.className = `join chosen${inLobby && teams.length ? " with-teams" : ""}`;
  app.innerHTML = `
    <header class="page-head">
      <p class="game-name">Spil ${code}</p>
    </header>
    <div class="portrait">
      <img src="${imageFor(me.id)}" alt="${me.name}">
      <span class="tag">${me.name}</span>
    </div>
    ${inLobby ? lobbyText(me, teams, myTeam) : gameText(me, s)}`;

  app.querySelector("#switch")?.addEventListener("click", () => release(me));
  app.querySelectorAll("[data-team]").forEach((btn) =>
    btn.addEventListener("click", () => joinTeam(me, btn.dataset.team)),
  );
}

function lobbyText(me, teams, myTeam) {
  if (!teams.length) {
    return `
      <h1>Du er ${me.name}</h1>
      <p class="lede">Holdene er ikke lavet endnu. Når de er klar, vælger du dit hold her.</p>
      <button class="secondary" id="switch">Skift karakter</button>`;
  }
  return `
    <h1>${myTeam ? `Du er på ${escape(myTeam.name)}` : "Vælg dit hold"}</h1>
    <p class="lede">${
      myTeam ? "Du kan skifte hold, indtil spillet starter." : `Du er ${me.name}. Tryk på det hold, du vil være på.`
    }</p>
    <ul class="team-options">
      ${teams
        .map((t) => {
          const isMine = myTeam?.id === t.id;
          const full = !isMine && t.members.length >= t.max;
          const others = t.members.filter((id) => id !== me.id);
          return `
            <li>
              <button class="team-option${isMine ? " mine" : ""}" data-team="${t.id}" style="--team:${t.color}"
                ${isMine || full ? "disabled" : ""} aria-pressed="${isMine}">
                <span class="team-icon" aria-hidden="true">${t.icon}</span>
                <span class="team-option-text">
                  <span class="team-option-name">${escape(t.name)}</span>
                  <span class="team-option-who">${
                    others.length ? namesList(others) : isMine ? "Kun dig indtil videre" : "Ingen endnu"
                  }</span>
                </span>
                <span class="team-option-count">${isMine ? "Dit hold" : full ? "Fuldt" : `${t.members.length} af ${t.max}`}</span>
              </button>
            </li>`;
        })
        .join("")}
    </ul>
    <button class="text-button" id="switch">Skift karakter</button>`;
}

function gameText(me, s) {
  const team = playingTeams(game.teams, game.teamOf, players()).find((t) => t.members.includes(me.id));
  const points = (team && game.scores?.[team.id]) || 0;
  const mates = team ? team.members.filter((id) => id !== me.id) : [];
  const teamLine = team
    ? `<p class="team-line" style="--team:${team.color}">${
        mates.length ? `${team.icon} ${escape(team.name)} med ${namesList(mates)}` : "Du spiller alene"
      }</p>`
    : "";
  const we = mates.length ? "I" : "Du";
  return `
    <h1>${s.paused ? "Pause" : `${points} point`}</h1>
    ${teamLine}
    <p class="lede">${
      s.paused ? `Spillet er sat på pause. ${we} har ${points} point.` : "Spillet er i gang. Kig på storskærmen."
    }</p>`;
}

async function claim(id) {
  if (busy || mine()) return;
  busy = true;
  const c = CHARACTERS.find((x) => x.id === id);
  app.querySelector(`[data-id="${id}"]`)?.classList.add("claiming");
  try {
    // The database rules only allow this if nobody has the character yet.
    await set(ref(db, `games/${code}/players/${id}`), { uid, joinedAt: serverTimestamp() });
  } catch (err) {
    toast(players()[id] ? `${c.name} blev taget lige før dig. Vælg en anden.` : describeError(err));
    render();
  } finally {
    busy = false;
  }
}

async function joinTeam(me, teamId) {
  if (busy) return;
  const team = teamList(game.teams, game.teamOf, players()).find((t) => t.id === teamId);
  if (!team || team.members.length >= team.max) return toast("Holdet er fuldt. Vælg et andet.");
  busy = true;
  try {
    await set(ref(db, `games/${code}/teamOf/${me.id}`), teamId);
  } catch (err) {
    toast(describeError(err));
  } finally {
    busy = false;
  }
}

async function release(me) {
  if (busy) return;
  busy = true;
  try {
    // Leave the team and clear the connected mark first: the rules only allow that while you
    // still own the character.
    await remove(ref(db, `games/${code}/teamOf/${me.id}`));
    await onDisconnect(ref(db, `games/${code}/presence/${me.id}`)).cancel();
    await remove(ref(db, `games/${code}/presence/${me.id}`));
    presenceFor = null;
    await remove(ref(db, `games/${code}/players/${me.id}`));
  } catch (err) {
    toast(describeError(err));
  } finally {
    busy = false;
  }
}

// ---------- helpers ----------

function showError(message) {
  app.className = "join";
  app.innerHTML = `
    <header class="page-head">
      <p class="game-name">The Great Christmas Party Game</p>
      <h1>Kan ikke komme ind</h1>
      <p class="lede">${message}</p>
    </header>`;
}

function escape(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
}

function readSavedCode() {
  try {
    return localStorage.getItem(CODE_KEY);
  } catch {
    return null;
  }
}

function saveCode(value) {
  try {
    if (value) localStorage.setItem(CODE_KEY, value);
    else localStorage.removeItem(CODE_KEY);
  } catch {
    /* private mode: the code just isn't remembered */
  }
}

let toastTimer;
function toast(message) {
  toastEl.textContent = message;
  toastEl.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => (toastEl.hidden = true), 4000);
}
