// Big screen: creates the game, shows the code, follows the admin's controls and plays all sound.
import { db, signIn, describeError } from "./firebase.js?v=2";
import { CHARACTERS, imageFor } from "./characters.js?v=2";
import { DREJEBOG, LOBBY_STATE } from "./drejebog.js?v=2";
import { loadSounds, soundUrl, joinLineFor } from "./sounds.js?v=2";
import { teamList, playingTeams, formatLabel } from "./teams.js?v=2";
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
const teamsEl = document.getElementById("teams");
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
let game = {};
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
  if (!confirm("Lav en ny spilkode? Alle skal skrive den nye kode igen.")) return;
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
  game = {};
  stopMusic();

  const onError = (err) => (statusEl.textContent = describeError(err));
  let first = true;
  let lastSoundId = null;
  listeners = [
    onValue(
      ref(db, `games/${code}`),
      async (snap) => {
        game = snap.val() || {};
        // The admin deleted this game: start a fresh one.
        if (!game.meta) return showGame(await createGame());
        updateLineup(!first);
        render();
        playMusic(game.music?.path || null);
        // A sound the admin sends is played once. The one already there when the screen opens is skipped.
        const sound = game.sound;
        if (sound?.id !== lastSoundId) {
          if (!first && sound?.path) playSound(sound.path);
          lastSoundId = sound?.id ?? null;
        }
        first = false;
      },
      onError,
    ),
  ];
}

// ---------- Views ----------

const players = () => game.players || {};

function render() {
  const s = { ...LOBBY_STATE, ...(game.state || {}) };
  const view = s.phase === "lobby" ? "lobby" : s.showScores ? "scores" : "step";
  screenEl.dataset.view = view;
  lineup.hidden = view !== "lobby";
  stage.hidden = view !== "step";
  scoreboard.hidden = view !== "scores";
  pauseEl.hidden = !s.paused;

  const teams = teamList(game.teams, game.teamOf, players());
  renderLobbyTeams(view === "lobby" ? teams : []);

  const n = Object.keys(players()).length;
  if (view === "lobby") {
    const format = formatLabel(teams.filter((t) => t.members.length));
    statusEl.textContent =
      n === 0
        ? "Ingen er med endnu."
        : `${n === CHARACTERS.length ? "Alle seks er med." : `${n} af ${CHARACTERS.length} er med.`}${
            format ? ` Der spilles ${format}.` : ""
          }`;
  } else {
    statusEl.textContent = `Del ${s.step + 1} af ${DREJEBOG.length}`;
  }
  if (view === "step") renderStep(s);
  if (view === "scores") renderScores();
}

// Lobby: the teams people can join, with who is on them so far.
function renderLobbyTeams(teams) {
  teamsEl.hidden = !teams.length;
  teamsEl.innerHTML = teams
    .map(
      (t) => `
      <li class="team-chip" style="--team:${t.color}">
        <span class="team-icon" aria-hidden="true">${t.icon}</span>
        <span class="team-chip-name">${t.name}</span>
        <span class="team-chip-faces">${t.members.map((id) => `<img src="${imageFor(id)}" alt="">`).join("")}</span>
        <span class="team-chip-count">${t.members.length}/${t.max}</span>
      </li>`,
    )
    .join("");

  // A coloured strip with the team on each player's portrait.
  for (const c of CHARACTERS) {
    const badge = lineup.querySelector(`[data-id="${c.id}"] .team-badge`);
    const team = teams.find((t) => t.members.includes(c.id));
    badge.hidden = !team;
    if (team) {
      badge.textContent = `${team.icon} ${team.name}`;
      badge.style.setProperty("--team", team.color);
    }
  }
}

function renderStep(s) {
  const step = DREJEBOG[s.step] || DREJEBOG[0];
  stage.innerHTML = `
    <h2 class="stage-title">${step.title}</h2>
    ${step.text ? `<p class="stage-text">${step.text}</p>` : ""}
    ${step.answer && s.reveal ? `<p class="stage-answer">${step.answer}</p>` : ""}`;
}

function renderScores() {
  const scores = game.scores || {};
  const list = playingTeams(game.teams, game.teamOf, players())
    .map((t) => ({ ...t, points: scores[t.id] || 0 }))
    .sort((a, b) => b.points - a.points);
  scoreboard.innerHTML = list
    .map(
      (t, i) => `
      <li class="score-row${i === 0 && t.points > 0 ? " leader" : ""}" style="--team:${t.color}">
        <span class="score-rank">${i + 1}</span>
        <span class="score-faces">${t.members.map((id) => `<img src="${imageFor(id)}" alt="">`).join("")}</span>
        <span class="score-name">${t.icon ? `${t.icon} ` : ""}${t.name}</span>
        <span class="score-points">${t.points} <small>point</small></span>
      </li>`,
    )
    .join("");
}

function buildLineup() {
  lineup.innerHTML = CHARACTERS.map(
    (c) => `
      <li class="slot" data-id="${c.id}">
        <img src="${imageFor(c.id)}" alt="">
        <span class="team-badge" hidden></span>
        <span class="tag">${c.name}</span>
      </li>`,
  ).join("");
}

function updateLineup(celebrate) {
  const now = new Set(Object.keys(players()));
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
