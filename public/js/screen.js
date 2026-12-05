// Big screen: creates the game, shows the code, follows the admin's controls and plays all sound.
import { db, signIn, describeError } from "./firebase.js?v=2";
import { CHARACTERS, imageFor } from "./characters.js?v=2";
import { DREJEBOG, LOBBY_STATE } from "./drejebog.js?v=2";
import { loadSounds, soundUrl, joinLineFor } from "./sounds.js?v=2";
import {
  ref,
  get,
  set,
  onValue,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const CODE_KEY = "tgcpg.screenCode";
const screenEl = document.querySelector(".screen");
const lineup = document.getElementById("lineup");
const stage = document.getElementById("stage");
const scoreboard = document.getElementById("scoreboard");
const codeEl = document.getElementById("game-code");
const codeChip = document.getElementById("code-chip");
const urlEl = document.getElementById("join-url");
const statusEl = document.getElementById("status");
const newGameBtn = document.getElementById("new-game");
const pauseEl = document.getElementById("pause");
const startEl = document.getElementById("start");

let uid = null;
let listeners = [];
let players = {};
let scores = {};
let gameState = LOBBY_STATE;
let claimed = new Set();
let sounds = {};

urlEl.textContent = joinAddress();
buildLineup();
loadSounds().then((s) => (sounds = s));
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
  codeChip.textContent = `Spilkode ${code}`;
  listeners.forEach((off) => off());
  claimed = new Set();
  players = {};
  scores = {};
  stopMusic();

  const path = (p) => ref(db, `games/${code}/${p}`);
  const onError = (err) => (statusEl.textContent = describeError(err));
  let firstPlayers = true;
  let firstSound = true;
  listeners = [
    onValue(path("players"), (snap) => {
      players = snap.val() || {};
      updateLineup(!firstPlayers);
      firstPlayers = false;
      render();
    }, onError),
    onValue(path("scores"), (snap) => {
      scores = snap.val() || {};
      render();
    }, onError),
    onValue(path("state"), (snap) => {
      gameState = { ...LOBBY_STATE, ...(snap.val() || {}) };
      render();
    }, onError),
    // A sound the admin sends is played once. The one already there when the screen opens is skipped.
    onValue(path("sound"), (snap) => {
      const sound = snap.val();
      if (!firstSound && sound?.path) playSound(sound.path);
      firstSound = false;
    }, onError),
    onValue(path("music"), (snap) => playMusic(snap.val()?.path || null), onError),
  ];
}

// ---------- Views ----------

function render() {
  const s = gameState;
  const view = s.phase === "lobby" ? "lobby" : s.showScores ? "scores" : "step";
  screenEl.dataset.view = view;
  lineup.hidden = view !== "lobby";
  stage.hidden = view !== "step";
  scoreboard.hidden = view !== "scores";
  pauseEl.hidden = !s.paused;

  const n = Object.keys(players).length;
  if (view === "lobby") {
    statusEl.textContent =
      n === 0 ? "Ingen er med endnu." : n === CHARACTERS.length ? "Alle seks er med." : `${n} af ${CHARACTERS.length} er med.`;
  } else {
    statusEl.textContent = `Del ${s.step + 1} af ${DREJEBOG.length}`;
  }
  if (view === "step") renderStep();
  if (view === "scores") renderScores();
}

function renderStep() {
  const step = DREJEBOG[gameState.step] || DREJEBOG[0];
  stage.innerHTML = `
    <h2 class="stage-title">${step.title}</h2>
    ${step.text ? `<p class="stage-text">${step.text}</p>` : ""}
    ${step.answer && gameState.reveal ? `<p class="stage-answer">${step.answer}</p>` : ""}`;
}

function renderScores() {
  const joined = CHARACTERS.filter((c) => players[c.id]);
  const list = (joined.length ? joined : CHARACTERS)
    .map((c) => ({ ...c, points: scores[c.id] || 0 }))
    .sort((a, b) => b.points - a.points);
  scoreboard.innerHTML = list
    .map(
      (c, i) => `
      <li class="score-row${i === 0 && c.points > 0 ? " leader" : ""}">
        <span class="score-rank">${i + 1}</span>
        <img src="${imageFor(c.id)}" alt="">
        <span class="score-name">${c.name}</span>
        <span class="score-points">${c.points} <small>point</small></span>
      </li>`,
    )
    .join("");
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

function updateLineup(celebrate) {
  const now = new Set(Object.keys(players));
  for (const c of CHARACTERS) {
    const slot = lineup.querySelector(`[data-id="${c.id}"]`);
    const isIn = now.has(c.id);
    slot.classList.toggle("claimed", isIn);
    slot.setAttribute("aria-label", `${c.name}: ${isIn ? "med" : "ledig"}`);
    // Only celebrate people who join while the screen is watching, not the ones already in.
    if (isIn && !claimed.has(c.id) && celebrate) {
      slot.classList.remove("reveal");
      void slot.offsetWidth;
      slot.classList.add("reveal");
      const line = joinLineFor(sounds, c.id);
      if (line) playSound(line);
    }
  }
  claimed = now;
}

// ---------- Sound ----------
// Browsers only allow sound after someone has clicked the page, so the screen starts behind a button.

let audioOn = false;
let voices = 0;
const music = new Audio();
music.loop = true;
const MUSIC_VOLUME = 0.45;
music.volume = MUSIC_VOLUME;
let musicPath = null;

startEl.querySelector("button").addEventListener("click", () => {
  audioOn = true;
  startEl.hidden = true;
  document.documentElement.requestFullscreen?.().catch(() => {});
  if (musicPath) music.play().catch(() => {});
});

function playSound(path) {
  if (!audioOn) return;
  const voice = new Audio(soundUrl(path));
  voices++;
  duck();
  const done = () => {
    voices = Math.max(0, voices - 1);
    duck();
  };
  voice.addEventListener("ended", done);
  voice.addEventListener("error", done);
  voice.play().catch(done);
}

// Music goes quiet while someone is talking.
function duck() {
  music.volume = voices > 0 ? MUSIC_VOLUME * 0.3 : MUSIC_VOLUME;
}

function playMusic(path) {
  if (path === musicPath) return;
  musicPath = path;
  if (!path) return stopMusic();
  music.src = soundUrl(path);
  if (audioOn) music.play().catch(() => {});
}

function stopMusic() {
  musicPath = null;
  music.pause();
  music.removeAttribute("src");
}

// ---------- helpers ----------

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
