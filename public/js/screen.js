// Big screen: creates the game, shows the code and lights up characters as players join.
import { db, signIn, describeError } from "./firebase.js";
import { CHARACTERS, imageFor } from "./characters.js";
import {
  ref,
  get,
  set,
  onValue,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const CODE_KEY = "tgcpg.screenCode";
const lineup = document.getElementById("lineup");
const codeEl = document.getElementById("game-code");
const urlEl = document.getElementById("join-url");
const statusEl = document.getElementById("status");
const newGameBtn = document.getElementById("new-game");

let uid = null;
let unsubscribe = null;
let claimed = new Set();
let firstSnapshot = true;

urlEl.textContent = joinAddress();
buildLineup();
start();

async function start() {
  try {
    uid = (await signIn()).uid;
    const saved = readSavedCode();
    const code = saved && (await isMyGame(saved)) ? saved : await createGame();
    showGame(code);
  } catch (err) {
    statusEl.textContent = describeError(err);
  }
}

newGameBtn.addEventListener("click", async () => {
  if (!confirm("Start et nyt spil med en ny kode? Alle skal skrive den nye kode igen.")) return;
  newGameBtn.disabled = true;
  try {
    showGame(await createGame());
  } catch (err) {
    statusEl.textContent = describeError(err);
  } finally {
    newGameBtn.disabled = false;
  }
});

async function isMyGame(code) {
  const snap = await get(ref(db, `games/${code}/meta/host`));
  return snap.val() === uid;
}

// Pick a random four-digit code. The rules refuse a code that is already in use, so try again.
async function createGame() {
  for (let attempt = 0; attempt < 10; attempt++) {
    const code = String(Math.floor(1000 + Math.random() * 9000));
    try {
      await set(ref(db, `games/${code}/meta`), { host: uid, createdAt: serverTimestamp() });
      saveCode(code);
      return code;
    } catch (err) {
      if (!/permission/i.test(err?.message || "")) throw err;
    }
  }
  throw new Error("Kunne ikke finde en ledig spilkode. Genindlæs siden.");
}

function showGame(code) {
  codeEl.textContent = code;
  codeEl.setAttribute("aria-label", `Spilkode ${code.split("").join(" ")}`);
  unsubscribe?.();
  firstSnapshot = true;
  unsubscribe = onValue(
    ref(db, `games/${code}/players`),
    (snap) => updateLineup(snap.val() || {}),
    (err) => (statusEl.textContent = describeError(err)),
  );
}

function buildLineup() {
  lineup.innerHTML = CHARACTERS.map(
    (c) => `
      <li class="slot" data-id="${c.id}">
        <img src="${imageFor(c.id)}" alt="">
        <span class="tag">${c.name}</span>
      </li>`,
  ).join("");
}

function updateLineup(players) {
  const now = new Set(Object.keys(players));
  for (const c of CHARACTERS) {
    const slot = lineup.querySelector(`[data-id="${c.id}"]`);
    const isIn = now.has(c.id);
    slot.classList.toggle("claimed", isIn);
    slot.setAttribute("aria-label", `${c.name}: ${isIn ? "med" : "ledig"}`);
    // Only celebrate people who join while the screen is watching, not the ones already in.
    if (isIn && !claimed.has(c.id) && !firstSnapshot) {
      slot.classList.remove("reveal");
      void slot.offsetWidth;
      slot.classList.add("reveal");
    }
  }
  claimed = now;
  firstSnapshot = false;

  const n = now.size;
  statusEl.textContent =
    n === 0
      ? "Ingen er med endnu."
      : n === CHARACTERS.length
        ? "Alle seks er med."
        : `${n} af ${CHARACTERS.length} er med.`;
}

// The address people type on their phones, without https:// and without the screen page.
function joinAddress() {
  const path = location.pathname.replace(/screen(\.html)?$/, "").replace(/\/$/, "");
  return location.host + path;
}

function readSavedCode() {
  try {
    return localStorage.getItem(CODE_KEY);
  } catch {
    return null;
  }
}

function saveCode(code) {
  try {
    localStorage.setItem(CODE_KEY, code);
  } catch {
    /* the screen just gets a new code after a reload */
  }
}
