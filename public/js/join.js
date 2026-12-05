// Phone page: enter the game code from the big screen, then pick one of the six characters.
import { db, signIn, describeError } from "./firebase.js?v=2";
import { CHARACTERS, imageFor } from "./characters.js?v=2";
import { LOBBY_STATE } from "./drejebog.js?v=2";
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
let players = {};
let gameState = LOBBY_STATE;
let scores = {};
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
    <p class="game-name">The Great Christmas Party Game</p>
    <h1>Skriv spilkoden</h1>
    <p class="lede">Koden står på storskærmen.</p>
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
    const value = input.value.trim();
    if (!/^\d{4}$/.test(value)) return renderCodeEntry("Koden er fire cifre.", value);
    const button = form.querySelector("button");
    button.disabled = true;
    button.textContent = "Finder spillet …";
    try {
      if (await gameExists(value)) enterGame(value);
      else renderCodeEntry(`Der findes intet spil med koden ${value}. Tjek koden på storskærmen.`, value);
    } catch (err) {
      renderCodeEntry(describeError(err), value);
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
  const onError = (err) => showError(describeError(err));
  listeners = [
    onValue(ref(db, `games/${code}/players`), (snap) => {
      players = snap.val() || {};
      render();
    }, onError),
    onValue(ref(db, `games/${code}/state`), (snap) => {
      gameState = { ...LOBBY_STATE, ...(snap.val() || {}) };
      render();
    }, onError),
    onValue(ref(db, `games/${code}/scores`), (snap) => {
      scores = snap.val() || {};
      render();
    }, onError),
  ];
}

function leaveGame() {
  listeners.forEach((off) => off());
  listeners = [];
  code = null;
  players = {};
  saveCode(null);
  renderCodeEntry();
}

// ---------- Step 2: pick a character ----------

function mine() {
  return CHARACTERS.find((c) => players[c.id]?.uid === uid);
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
  const free = CHARACTERS.filter((c) => !players[c.id]).length;
  app.className = "join";
  app.innerHTML = `
    <p class="game-name">Spil ${code}</p>
    <h1>Vælg din karakter</h1>
    <p class="lede">${
      free === 0
        ? "Alle seks karakterer er taget, så spillet er fuldt."
        : "Tryk på den, du vil spille som. Hver karakter kan kun vælges af én."
    }</p>
    <div class="roster">
      ${CHARACTERS.map((c) => {
        const taken = Boolean(players[c.id]);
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
  app.querySelector("#other-code").addEventListener("click", leaveGame);
}

function renderChosen(me) {
  app.className = "join chosen";
  app.innerHTML = `
    <p class="game-name">Spil ${code}</p>
    <div class="portrait">
      <img src="${imageFor(me.id)}" alt="${me.name}">
      <span class="tag">${me.name}</span>
    </div>
    ${chosenText(me)}`;
  document.getElementById("switch")?.addEventListener("click", () => release(me));
}

function chosenText(me) {
  const points = scores[me.id] || 0;
  if (gameState.phase === "lobby") {
    return `
      <h1>Du er ${me.name}</h1>
      <p class="lede">Hold øje med storskærmen. Spillet starter, når alle er klar.</p>
      <button class="secondary" id="switch">Skift karakter</button>`;
  }
  if (gameState.paused) {
    return `
      <h1>Pause</h1>
      <p class="lede">Spillet er sat på pause. Du har ${points} point.</p>`;
  }
  return `
    <h1>${points} point</h1>
    <p class="lede">Spillet er i gang. Kig på storskærmen.</p>`;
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
    toast(players[id] ? `${c.name} blev taget lige før dig. Vælg en anden.` : describeError(err));
    render();
  } finally {
    busy = false;
  }
}

async function release(me) {
  if (busy) return;
  busy = true;
  try {
    // Clear the connected mark first: the rules only allow it while you still own the character.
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
    <p class="game-name">The Great Christmas Party Game</p>
    <h1>Kan ikke komme ind</h1>
    <p class="lede">${message}</p>`;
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
