// Big screen: creates the game, shows the code, follows the admin's controls and plays all sound.
import { db, signIn, describeError } from "./firebase.js?v=2";
import { CHARACTERS, HOST, imageFor } from "./characters.js?v=2";
import { DREJEBOG, LOBBY_STATE } from "./drejebog.js?v=2";
import { loadSounds, soundUrl } from "./sounds.js?v=2";
import { teamList, playingTeams, teamIdOf, formatLabel, nameOf } from "./teams.js?v=2";
import { rulesForStep } from "./regler.js?v=2";
import { roundLabel } from "./runde.js?v=2";
import { GUESSES, COUNTDOWN, isRight, pointsFor, progress } from "./kendis.js?v=2";
import { GRACE_MS, rankPins, formatKm, secondsLeft } from "./sted.js?v=2";
import { createMap, pinElement, drawLines } from "./map.js?v=2";
import { COUNTDOWN as FB_COUNTDOWN, boardHtml, galleryHtml, isPhotoBoard, drawStrings, score, formatPoints } from "./forbind.js?v=2";
import {
  ref,
  get,
  set,
  update,
  remove,
  onDisconnect,
  increment,
  onValue,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";
import { watchVersion } from "./version.js?v=2";
import { kendisNews, stedNews, forbindNews, raceNews, standingsNews, storedNews } from "./news.js?v=2";
import { TYPED_TRIES, PENALTY_SECONDS, raceIsRight, racePlaces, raceOver } from "./race.js?v=2";
import { giftById, giftLabel, giftWinner, giftBonus, giftArt } from "./gifts.js?v=2";

const CODE_KEY = "tgcpg.screenCode";
const screenEl = document.querySelector(".screen");
const lineup = document.getElementById("lineup");
const teamsEl = document.getElementById("teams");
const stage = document.getElementById("stage");
const scoresEl = document.getElementById("scores");
const scoreboard = document.getElementById("scoreboard");
const scoresTitle = document.getElementById("scores-title");
const tickerEl = document.getElementById("ticker");
const tickerTrack = document.getElementById("ticker-track");
const codeEl = document.getElementById("game-code");
const codeChip = document.getElementById("code-chip");
const urlEl = document.getElementById("join-url");
const statusEl = document.getElementById("status");
const newGameBtn = document.getElementById("new-game");
const pauseEl = document.getElementById("pause");
const startEl = document.getElementById("start");
const giftChip = document.getElementById("gift-chip");
const giftShow = document.getElementById("gift-show");

let uid = null;
let listeners = [];
let game = {};
let claimed = new Set();
const SHOT_JOIN = "skud/pistolskud.mp3";
let sounds = {};
let gameCode = null;
let secret = null; // the current kendis answer and picture; only the big screen and the admin can read it
let placeSecret = null; // where the current "Hvor i verden?" photo was taken
let boardSecret = null; // which boxes belong together in "Hvad hører sammen?"
let serverOffset = 0; // this computer's clock vs. Firebase's, so every device counts down alike
onValue(ref(db, ".info/serverTimeOffset"), (snap) => (serverOffset = snap.val() || 0));
// After a dropped connection Firebase has cleared the "screen on" mark, so set it again.
onValue(ref(db, ".info/connected"), (snap) => {
  if (snap.val() === true && gameCode) markScreen(gameCode);
});
const serverNow = () => Date.now() + serverOffset;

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
  markScreen(code);
  gameCode = code;
  claimed = new Set();
  game = {};
  secret = null;
  placeSecret = null;
  boardSecret = null;
  raceSecret = null;
  stopMusic();

  const onError = (err) => (statusEl.textContent = describeError(err));
  let first = true;
  let lastSoundId = null;
  const revealedRounds = new Set(); // the rounds whose reveal has had its sound
  let lastView = null;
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
        // A round is revealed: a little magic, once per round. Rounds already revealed when the
        // screen opens are skipped. (Firebase shows a write before the server accepts it, so a
        // refused reveal flickers; counting by round keeps that from playing the sound again.)
        for (const round of [game.kendis, game.sted, game.forbind, game.race]) {
          if (round?.status !== "revealed" || revealedRounds.has(round.key)) continue;
          revealedRounds.add(round.key);
          if (!first) playSound(round === game.race ? "effekter/jubel.mp3" : "effekter/magi.mp3");
        }
        // The winners are shown: a cheer as the winner's block comes up.
        const st = { ...LOBBY_STATE, ...(game.state || {}) };
        const view = st.phase === "playing" && !st.showScores && !st.showRules ? DREJEBOG[st.step]?.type : null;
        if (view === "finale" && lastView !== "finale" && !first) setTimeout(() => playSound("effekter/jubel.mp3"), 2900);
        lastView = view;
        announceGifts(first);
        first = false;
        judge();
        boardsDone();
        judgeRace();
        awardGifts();
        saveRevealed();
      },
      onError,
    ),
    onValue(
      ref(db, `secrets/${code}`),
      (snap) => {
        const all = snap.val() || {};
        secret = all.kendis || (all.key ? all : null); // older games kept the kendis at the top
        placeSecret = all.sted || null;
        boardSecret = all.forbind || null;
        raceSecret = all.race || null;
        render();
        judge();
        judgeRace();
      },
      () => {},
    ),
  ];
}

// Every revealed round is saved under games/<code>/history/<type>/<index>, so the admin can show it
// again later ("Vis igen"). Only the big screen writes it; showing it again changes nothing.
const savedRounds = new Map(); // path -> what this screen last wrote there
function saveRevealed() {
  for (const type of ["kendis", "sted", "forbind", "race"]) {
    const round = game[type];
    if (round?.status !== "revealed" || !Number.isInteger(round.index)) continue;
    const path = `history/${type}/${round.index}`;
    const copy = JSON.stringify(round);
    if (JSON.stringify(game.history?.[type]?.[round.index] ?? null) === copy || savedRounds.get(path) === copy) continue;
    savedRounds.set(path, copy);
    set(ref(db, `games/${gameCode}/${path}`), round).catch(() => savedRounds.delete(path));
  }
}

// The round on the big screen: the one being played, or a saved one the admin shows again.
function shownRound(type) {
  const review = game.state?.review;
  return (review?.type === type && game.history?.[type]?.[review.index]) || game[type];
}

// Tell the admin which game this screen shows. Firebase clears the mark when the screen goes away.
function markScreen(code) {
  if (gameCode && gameCode !== code) {
    const old = ref(db, `games/${gameCode}/screen`);
    onDisconnect(old).cancel().catch(() => {});
    remove(old).catch(() => {});
  }
  const mark = ref(db, `games/${code}/screen`);
  onDisconnect(mark)
    .remove()
    .then(() => set(mark, true))
    .catch(() => {});
}

// ---------- Views ----------

const players = () => game.players || {};

function render() {
  const s = { ...LOBBY_STATE, ...(game.state || {}) };
  const view = s.phase === "lobby" ? "lobby" : s.showScores || currentStep(s).type === "standings" ? "scores" : "step";
  screenEl.dataset.view = view;
  lineup.hidden = view !== "lobby";
  stage.hidden = view !== "step";
  scoresEl.hidden = view !== "scores";
  pauseEl.hidden = !s.paused;

  const teams = teamList(game.teams, game.teamOf, players());
  renderLobbyTeams(view === "lobby" ? teams : []);

  const n = Object.keys(players()).length;
  if (view === "lobby") {
    const format = formatLabel(teams.filter((t) => t.members.length));
    statusEl.textContent =
      n === 0
        ? "Ingen er med endnu."
        : `${n === CHARACTERS.length ? "Alle fem er med." : `${n} af ${CHARACTERS.length} er med.`}${
            format ? ` Der spilles ${format}.` : ""
          }`;
  } else {
    statusEl.textContent = `Del ${s.step + 1} af ${DREJEBOG.length}`;
  }
  if (view === "step" && (s.showRules || currentStep(s).type === "rules")) renderRules(s);
  else if (view === "step" && currentStep(s).type === "kendis") renderKendis(currentStep(s));
  else if (view === "step" && currentStep(s).type === "sted") renderSted(currentStep(s));
  else if (view === "step" && currentStep(s).type === "forbind") renderForbind(currentStep(s));
  else if (view === "step" && currentStep(s).type === "race") renderRace(currentStep(s));
  else if (view === "step" && currentStep(s).type === "finale") renderFinale();
  else if (view === "step") renderStep(s);
  if (view === "scores") renderScores(s.showScores ? null : currentStep(s));
  renderGiftChip(view === "step" && !s.showRules ? currentStep(s).type : null);
}

// Lobby: the teams people can join, with who is on them so far.
function renderLobbyTeams(teams) {
  teamsEl.hidden = !teams.length;
  teamsEl.innerHTML = teams
    .map(
      (t) => `
      <li class="team-chip paper" style="--team:${t.color}">
        <span class="team-chip-name">${escape(t.name)}</span>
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
      badge.textContent = team.name;
      badge.style.setProperty("--team", team.color);
    }
  }
}

const currentStep = (s) => DREJEBOG[s.step] || DREJEBOG[0];

function renderStep(s) {
  const step = currentStep(s);
  stage.dataset.key = "";
  const chapter = /^Kapitel (\d+)$/.exec(step.title);
  stage.className = chapter ? "stage title-stage chapter-stage" : "stage title-stage";
  stage.innerHTML = `
    ${chapter ? `<h2 class="chapter-title"><span>Kapitel</span> <b>${chapter[1]}</b></h2>` : `<h2 class="stage-title">${step.title}</h2>`}
    ${step.text ? `<p class="stage-text">${step.text}</p>` : ""}
    ${step.answer && s.reveal ? `<p class="stage-answer paper">${step.answer}</p>` : ""}`;
}

// The chapter's rules on one sheet: how a round goes on the left, what it pays on the right.
function renderRules(s) {
  const rules = rulesForStep(s.step);
  statusEl.textContent = rules ? `Reglerne for ${rules.chapter.toLowerCase()}` : "Reglerne";
  const key = `rules:${rules?.chapter || ""}`;
  if (stage.dataset.key === key) return;
  stage.dataset.key = key;
  if (!rules) {
    stage.className = "stage title-stage";
    stage.innerHTML = '<h2 class="stage-title">Reglerne</h2>';
    return;
  }
  stage.className = "stage rules-stage";
  stage.innerHTML = `
    <article class="rules-sheet paper">
      <header class="rules-head">
        <p class="rules-kicker">Reglerne for ${rules.chapter.toLowerCase()}</p>
        <h2 class="rules-title">${rules.title}</h2>
      </header>
      <ol class="rules-steps">
        ${rules.steps.map((text, i) => `<li><span class="clue-no" aria-hidden="true">${i + 1}</span><p>${text}</p></li>`).join("")}
      </ol>
      <section class="rules-points" aria-label="${rules.pointsTitle}">
        <h3>${rules.pointsTitle}</h3>
        <dl>
          ${rules.points.map(([label, points]) => `<div><dt>${label}</dt><dd>${formatPoints(points)}</dd></div>`).join("")}
        </dl>
      </section>
      ${rules.practice ? `<p class="rules-practice">${rules.practice}</p>` : ""}
    </article>`;
}

// Everyone playing, best first. Equal points share a place. At the finale the gifts' extra points
// are counted in; before that they are only shown as the gifts each one holds.
function standings(withGifts = false) {
  const scores = game.scores || {};
  const bonus = giftBonus(game);
  const list = playingTeams(game.teams, game.teamOf, players())
    .map((t) => ({
      ...t,
      points: (scores[t.id] || 0) + (withGifts ? bonus[t.id]?.points || 0 : 0),
      gifts: bonus[t.id]?.gifts || [],
      bonus: withGifts ? bonus[t.id]?.points || 0 : 0,
    }))
    .sort((a, b) => b.points - a.points);
  list.forEach((t, i) => (t.rank = i > 0 && t.points === list[i - 1].points ? list[i - 1].rank : i + 1));
  return list;
}

// The standings. Between two chapters the run sheet shows them too, with the chapter in the title.
function renderScores(step) {
  const after = /^Stillingen (efter .+)$/.exec(step?.title || "");
  scoresTitle.innerHTML = after ? `Stillingen <small>${escape(after[1])}</small>` : "Stillingen";
  const list = standings();
  const n = list.length;
  // The winners get a slightly wider card. With many teams the place goes above the name.
  scoreboard.style.gridTemplateColumns =
    n > 1 ? list.map((t) => `minmax(0, ${t.rank === 1 ? 1.2 : 1}fr)`).join(" ") : "minmax(0, 40vw)";
  scoreboard.style.setProperty("--n", n);
  scoreboard.classList.toggle("many", n > 3);
  scoreboard.innerHTML = list
    .map(
      (t) => `
      <li class="standing paper${t.rank === 1 ? " first" : ""}" style="--team:${t.color};--h:${Math.max(60, 100 - (t.rank - 1) * (n > 3 ? 8 : 13))}%">
        <span class="rank">${t.rank}</span>
        <h3>${escape(t.name)}</h3>
        <span class="faces">${t.members.map((id) => `<img src="${imageFor(id)}" alt="">`).join("")}</span>
        ${giftTags(t)}
        <span class="points">${formatPoints(t.points)}<small>point</small></span>
      </li>`,
    )
    .join("");
  renderTicker([...standingsNews(list), ...storedNews(game.news)]);
}

// The end of the night: the top three on a podium, and everyone's points on a list beside it.
// The first time it is shown the podium builds up, third place first and the winner last.
const PODIUM_HEIGHT = { 1: 100, 2: 78, 3: 62 }; // percent of the tallest block, by place
function renderFinale() {
  const list = standings(true);
  const key = `finale:${list.map((t) => `${t.id}=${t.points}`).join(",")}`;
  if (stage.dataset.key === key) return;
  const build = !stage.dataset.key?.startsWith("finale:"); // a change of points only redraws
  stage.dataset.key = key;
  stage.className = `stage finale-stage${build ? " build" : ""}`;
  if (!list.length) {
    stage.innerHTML = `<h2 class="finale-title">Vinderne</h2><p class="stage-text">Ingen har fået point i aften.</p>`;
    return;
  }
  // The winner stands in the middle: second, first, third.
  const top = list.slice(0, 3);
  const podium = [top[1], top[0], top[2]].filter(Boolean);
  stage.innerHTML = `
    <h2 class="finale-title">Vinderne</h2>
    <ol class="finale-podium" style="--cols:${podium.length}">
      ${podium
        .map(
          (t) => `
        <li class="finale-place${t.rank === 1 ? " first" : ""}" style="--team:${t.color};--h:${PODIUM_HEIGHT[t.rank] || 40}%;--delay:${(2 - list.indexOf(t)) * 1.3 + 0.3}s">
          <span class="finale-faces">${t.members.map((id) => `<img src="${imageFor(id)}" alt="">`).join("")}</span>
          <div class="finale-block paper">
            <span class="finale-rank">${t.rank}</span>
            <h3>${escape(t.name)}</h3>
            <span class="finale-points">${formatPoints(t.points)} point</span>
            ${t.bonus ? `<span class="finale-gifts">${giftTags(t)} +${formatPoints(t.bonus)} for gaver</span>` : ""}
          </div>
        </li>`,
        )
        .join("")}
    </ol>
    <section class="finale-list paper" aria-labelledby="finale-list-title">
      <h3 id="finale-list-title">Alle point</h3>
      <ol>
        ${list
          .map(
            (t) => `
          <li style="--team:${t.color}">
            <span class="finale-list-rank">${t.rank}.</span>
            <span class="finale-list-name">${escape(t.name)}${t.gifts.length ? ` ${giftTags(t)}` : ""}</span>
            <span class="finale-list-points">${formatPoints(t.points)}</span>
          </li>`,
          )
          .join("")}
      </ol>
    </section>`;
}

// The news strip runs the headlines twice in a row, so the loop has no seam.
function renderTicker(lines) {
  tickerEl.hidden = !lines.length;
  const text = lines.join("|");
  if (tickerTrack.dataset.text === text) return; // rebuilding would restart the scroll
  tickerTrack.dataset.text = text;
  const items = lines.map((l) => `<span>${escape(l)}</span>`).join("");
  tickerTrack.innerHTML = items + items;
  tickerTrack.style.setProperty("--duration", `${Math.max(20, Math.round(text.length * 0.22))}s`);
}

function buildLineup() {
  // The game master's card stands up from the start, with his own sticker.
  const host = `
      <li class="slot paper claimed host" data-id="${HOST.id}" aria-label="${HOST.name}: spilmester">
        <img src="${imageFor(HOST.id)}" alt="">
        <span class="slot-name">${HOST.name}</span>
        <span class="ready" aria-hidden="true">Spilmester</span>
      </li>`;
  lineup.innerHTML = host + CHARACTERS.map(
    (c) => `
      <li class="slot paper" data-id="${c.id}">
        <img src="${imageFor(c.id)}" alt="">
        <span class="slot-name">${c.name}</span>
        <span class="team-badge" hidden></span>
        <span class="ready" aria-hidden="true">${c.name} er klar</span>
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
      // A pistol shot, and the "er klar" sticker is slapped onto the card.
      playSound(SHOT_JOIN);
    }
  }
  claimed = now;
}

// ---------- Kender du typen ----------
// The picture stays blurred while the clues come in. When every team is done (right, or out of
// guesses) the screen counts down from ten and shows who it was. The admin can pause the countdown.

function renderKendis(step) {
  const k = shownRound("kendis");
  stage.className = "stage kendis-stage";
  if (!k) {
    stage.dataset.key = "";
    stage.className = "stage title-stage";
    stage.innerHTML = `
      <p class="stage-kicker">${step.chapter || ""}</p>
      <h2 class="stage-title">${step.title}</h2>
      <p class="stage-text">Kig på billedet og gæt, hvem det er. Jo færre ledetråde I skal bruge, jo flere point.</p>`;
    statusEl.textContent = "Runden starter om lidt";
    return;
  }

  // Built once per kendis, so the picture can unblur smoothly instead of being replaced.
  if (stage.dataset.key !== k.key) {
    stage.dataset.key = k.key;
    stage.dataset.clues = "-1"; // nothing drawn yet, not even the empty lines
    stage.innerHTML = `
      <div class="sheet-wrap">
        <p class="worth paper" aria-live="assertive"><b></b><span></span></p>
        <article class="sheet">
          <figure class="kendis-photo">
            <img alt="">
            <figcaption class="kendis-name paper" hidden></figcaption>
          </figure>
          <div class="kendis-side">
            <header class="kendis-head">
              <h2 class="kendis-title">${step.title}?</h2>
              <p class="kendis-kicker"></p>
              <p class="kendis-hint" hidden></p>
            </header>
            <ol class="clues"></ol>
          </div>
        </article>
      </div>
      <ul class="kendis-teams" aria-label="Holdenes gæt"></ul>`;
  }

  const revealed = k.status === "revealed";
  const photo = stage.querySelector(".kendis-photo");
  const img = photo.querySelector("img");
  const src = revealed ? k.reveal?.image : secret?.key === k.key ? secret.image : null;
  if (src && img.getAttribute("src") !== src) img.src = src;
  photo.classList.toggle("revealed", revealed);
  photo.classList.toggle("empty", !src);

  stage.querySelector(".kendis-kicker").textContent = roundLabel(k, "Type");
  const hint = stage.querySelector(".kendis-hint");
  hint.hidden = !k.hint;
  hint.textContent = k.hint || "";

  // Clues: the shown ones with their text, the rest as empty numbered slots.
  const shown = (k.clues || []).length;
  if (stage.dataset.clues !== String(shown)) {
    const before = Math.max(0, Number(stage.dataset.clues));
    const grew = shown > before;
    stage.dataset.clues = String(shown);
    stage.querySelector(".clues").innerHTML = Array.from({ length: k.clueCount || shown }, (_, i) => {
      const text = k.clues?.[i];
      // Animate every clue that just appeared (all the rest at once when the answer is shown).
      const isNew = grew && i >= before && i < shown;
      return `
        <li class="clue${text ? "" : " waiting"}${isNew ? " new" : ""}">
          <span class="clue-no" aria-label="Ledetråd ${i + 1}">${i + 1}</span>
          ${text ? `<p class="clue-text">${escape(text)}</p>` : ""}
        </li>`;
    }).join("");
  }

  // The teams: a heart for every guess, faded when it is used, and the points for the ones who got it.
  const teams = playingTeams(game.teams, game.teamOf, players());
  const teamList = stage.querySelector(".kendis-teams");
  teamList.style.setProperty("--n", teams.length);
  teamList.innerHTML = teams
    .map((t) => {
      const p = progress(t.id, k, game.guesses, game.verdicts);
      const hearts = Array.from({ length: GUESSES }, (_, i) => {
        const g = p.list[i];
        const cls = !g ? "" : g.verdict?.ok ? "right" : g.verdict ? "used" : "pending";
        return `<svg class="${cls}"><use href="#hjerte"/></svg>`;
      }).join("");
      const note = p.right
        ? `<span class="team-note right${k.practice ? " void" : ""}">+${formatPoints(p.right.verdict.points)}</span>`
        : p.done
          ? '<span class="team-note">Ingen gæt tilbage</span>'
          : `<span class="guesses" aria-label="${p.left} gæt tilbage">${hearts}</span>`;
      return `
        <li class="team-card paper${p.right ? " is-right" : ""}${p.done && !p.right ? " is-out" : ""}" style="--team:${t.color}">
          <span class="faces">${t.members.map((id) => `<img src="${imageFor(id)}" alt="">`).join("")}</span>
          <span class="team-card-text">
            <span class="team-card-name">${escape(t.name)}</span>
            ${note}
          </span>
        </li>`;
    })
    .join("");

  fitClues();

  // The sticker on the sheet: what a right answer is worth, then the countdown to the answer.
  const worth = stage.querySelector(".worth");
  const counting = k.status === "countdown";
  worth.hidden = revealed;
  const value = counting ? String(k.countdown) : formatPoints(pointsFor(k.clue));
  if (worth.firstElementChild.textContent !== value) {
    worth.firstElementChild.textContent = value;
    worth.classList.toggle("long", value.length > 1); // "0,5" needs a smaller size than "3"
    worth.classList.remove("tick");
    void worth.offsetWidth;
    worth.classList.add("tick");
  }
  worth.lastElementChild.innerHTML = counting
    ? "Svaret<br>kommer om"
    : k.practice
      ? "point i en<br>rigtig runde"
      : "point for et<br>rigtigt svar nu";
  const name = photo.querySelector(".kendis-name");
  name.hidden = !revealed;
  if (revealed) name.textContent = k.reveal?.name || "";

  statusEl.textContent = revealed
    ? `Det var ${k.reveal?.name || ""}`
    : counting
      ? `Svaret kommer om ${k.countdown}`
      : k.practice
        ? `Prøverunde: et rigtigt svar nu ville give ${formatPoints(pointsFor(k.clue))} point, men tæller ikke`
        : `Et rigtigt svar nu giver ${formatPoints(pointsFor(k.clue))} point`;
}

// Long clues: shrink the text a step at a time until all of them fit.
function fitClues() {
  const list = stage.querySelector(".clues");
  if (!list) return;
  let scale = 1;
  list.style.setProperty("--clue-scale", scale);
  while (list.scrollHeight > list.clientHeight + 1 && scale > 0.6) {
    scale = Math.round((scale - 0.05) * 100) / 100;
    list.style.setProperty("--clue-scale", scale);
  }
}
addEventListener("resize", fitClues);
document.fonts?.ready.then(fitClues);

// A news item for the ticker, or nothing. The database refuses a news item without lines, and
// that would refuse the whole reveal with it (a round where nobody answered has no news).
function newsItem(key, lines) {
  return lines?.length ? { [`news/${key}`]: { at: serverTimestamp(), lines } } : {};
}

// Check new guesses against the answer and give points. Runs on the big screen only.
const judged = new Set();
async function judge() {
  const k = game.kendis;
  if (!k || !gameCode || k.status === "revealed" || secret?.key !== k.key) return;
  const all = game.guesses?.[k.key] || {};
  const verdicts = game.verdicts?.[k.key] || {};
  const changes = {};
  for (const [team, list] of Object.entries(all)) {
    let right = Object.values(verdicts[team] || {}).some((v) => v.ok);
    for (const n of Object.keys(list).sort()) {
      const id = `${k.key}/${team}/${n}`;
      if (verdicts[team]?.[n] || judged.has(id)) continue;
      judged.add(id);
      const ok = !right && isRight(list[n].text, secret);
      const points = ok ? pointsFor(list[n].clue) : 0;
      changes[`verdicts/${id}`] = ok ? { ok, points, as: secret.name } : { ok: false, points: 0 };
      if (points && !k.practice) changes[`scores/${team}`] = increment(points);
      right ||= ok;
    }
  }
  if (Object.keys(changes).length) {
    try {
      await update(ref(db, `games/${gameCode}`), changes);
    } catch {
      Object.keys(changes).forEach((path) => judged.delete(path.replace(/^verdicts\//, "")));
    }
    return; // the update comes back as a new snapshot, which checks the countdown
  }

  // Everyone is done: count down.
  const teams = playingTeams(game.teams, game.teamOf, players());
  const allDone = teams.length && teams.every((t) => progress(t.id, k, game.guesses, game.verdicts).done);
  if (k.status === "open" && allDone) {
    await update(ref(db, `games/${gameCode}/kendis`), { status: "countdown", countdown: COUNTDOWN }).catch(() => {});
  }
}

setInterval(() => {
  const k = game.kendis;
  const s = { ...LOBBY_STATE, ...(game.state || {}) };
  if (!k || k.status !== "countdown" || s.paused || !gameCode) return;
  if (s.phase !== "playing" || currentStep(s).type !== "kendis") return;
  const kendisRef = ref(db, `games/${gameCode}/kendis`);
  if (k.countdown > 1) update(kendisRef, { countdown: k.countdown - 1 }).catch(() => {});
  else if (secret?.key === k.key) {
    // When the answer comes, every clue is shown too.
    const clues = secret.clues?.length ? secret.clues : k.clues || [];
    const teams = playingTeams(game.teams, game.teamOf, players());
    update(ref(db, `games/${gameCode}`), {
      "kendis/status": "revealed",
      "kendis/countdown": 0,
      "kendis/clues": clues,
      "kendis/clue": Math.max(1, clues.length),
      "kendis/reveal": { name: secret.name, image: secret.image },
      ...(k.practice ? {} : newsItem(k.key, kendisNews(secret.name, teams, game.guesses?.[k.key], game.verdicts?.[k.key]))),
    }).catch((err) => console.warn("Kunne ikke vise svaret", err));
  }
}, 1000);

// ---------- Hvor i verden? ----------
// The photo fills the screen while everyone puts a pin on their phone. When time is up the screen
// works out the distances, gives points and swaps the photo for a map with every pin.

let placeMap = null; // { key, map }

function renderSted(step) {
  const st = shownRound("sted");
  stage.className = "stage sted-stage";
  if (!st) {
    stage.dataset.key = "";
    stage.className = "stage title-stage";
    stage.innerHTML = `
      <p class="stage-kicker">${step.chapter || ""}</p>
      <h2 class="stage-title">${step.title}</h2>
      <p class="stage-text">Et billede fra et sted i verden. Sæt en nål på kortet på din telefon. De tre tætteste får 3, 2 og 1 point.</p>`;
    statusEl.textContent = "Runden starter om lidt";
    return;
  }

  const viewKey = `sted:${st.key}`;
  if (stage.dataset.key !== viewKey) {
    stage.dataset.key = viewKey;
    placeMap?.map.remove();
    placeMap = null;
    stage.innerHTML = `
      <div class="sted-main paper">
        <img class="sted-photo" alt="">
        <div class="sted-map" hidden></div>
        <p class="sted-answer paper" hidden></p>
      </div>
      <aside class="sted-side">
        <header class="kendis-head">
          <p class="kendis-kicker"></p>
          <h2 class="kendis-title">${step.title}</h2>
        </header>
        <p class="sted-timer" aria-live="off"></p>
        <div class="sted-reveal" hidden>
          <p class="sted-note"></p>
        </div>
        <ol class="sted-players"></ol>
        <p class="sted-same paper" hidden></p>
      </aside>`;
  }

  const revealed = st.status === "revealed";
  // Small local places: everyone close enough shares first place. Say so in the corner.
  const same = stage.querySelector(".sted-same");
  same.hidden = !st.sameWithin;
  same.textContent = st.sameWithin
    ? `Her deler alle inden for ${formatKm(st.sameWithin).replace("under ", "")} førstepladsen og får de samme point.`
    : "";
  const photo = stage.querySelector(".sted-photo");
  if (st.image && photo.getAttribute("src") !== st.image) photo.src = st.image;
  photo.hidden = revealed;
  stage.querySelector(".sted-map").hidden = !revealed;
  stage.querySelector(".kendis-kicker").textContent = roundLabel(st, "Destination");

  stage.querySelector(".sted-reveal").hidden = !revealed || !st.reveal?.note;
  // The name goes on top of the map, not on the answer pin, so it never covers anyone's pin.
  stage.querySelector(".sted-answer").hidden = !revealed;
  if (revealed) {
    stage.querySelector(".sted-answer").textContent = st.reveal?.name || "";
    const note = stage.querySelector(".sted-note");
    note.textContent = st.reveal?.note || "";
    note.hidden = !st.reveal?.note;
  }
  stage.querySelector(".sted-timer").hidden = revealed;
  tickSted();

  const pins = game.pins?.[st.key] || {};
  const people = CHARACTERS.filter((c) => players()[c.id]);
  const color = (id) => playingTeams(game.teams, game.teamOf, players()).find((t) => t.members.includes(id))?.color;
  const list = stage.querySelector(".sted-players");
  if (!revealed) {
    list.innerHTML = people
      .map((c) => {
        const placed = Boolean(pins[c.id]);
        const done = Boolean(pins[c.id]?.done);
        return `
          <li class="sted-player paper${placed ? " placed" : ""}" style="--team:${color(c.id) || "var(--frost)"}">
            <img src="${imageFor(c.id)}" alt="">
            <span class="sted-player-name">${c.name}</span>
            <span class="sted-player-note">${done ? "Klar" : placed ? "Nål sat" : "Mangler"}</span>
          </li>`;
      })
      .join("");
    statusEl.textContent = "Sæt din nål på telefonen";
    return;
  }

  // Results: closest first, then the ones without a pin.
  const results = st.results || {};
  const ranked = people
    .map((c) => ({ c, r: results[c.id] }))
    .sort((a, b) => (a.r?.rank ?? 99) - (b.r?.rank ?? 99));
  list.innerHTML = ranked
    .map(
      ({ c, r }) => `
        <li class="sted-player paper result${r?.points ? " scored" : ""}" style="--team:${color(c.id) || "var(--frost)"}">
          <span class="sted-rank">${r ? r.rank : "–"}</span>
          <img src="${imageFor(c.id)}" alt="">
          <span class="sted-player-name">${c.name}</span>
          <span class="sted-player-note">${r ? formatKm(r.km) : "Ingen nål"}</span>
          <span class="sted-points${st.practice ? " void" : ""}">${r?.points ? `+${r.points}` : ""}</span>
        </li>`,
    )
    .join("");
  statusEl.textContent = `Det var ${st.reveal?.name || ""}${st.practice ? ". Prøverunden giver ingen point" : ""}`;
  showPlaceMap(st, pins, color);
}

async function showPlaceMap(st, pins, color) {
  if (placeMap?.key === st.key || !st.reveal) return;
  placeMap = { key: st.key, map: null };
  const el = stage.querySelector(".sted-map");
  try {
    const { map, maplibregl } = await createMap(el, { interactive: false });
    placeMap.map = map;
    const truth = [st.reveal.lng, st.reveal.lat];
    map.on("load", () => {
      map.resize();
      const lines = [];
      const bounds = new maplibregl.LngLatBounds(truth, truth);
      for (const [id, p] of Object.entries(pins)) {
        const at = [p.lng, p.lat];
        lines.push({ from: at, to: truth, color: "#2a0f14" });
        bounds.extend(at);
        new maplibregl.Marker({ element: pinElement({ image: imageFor(id), color: color(id) }) }).setLngLat(at).addTo(map);
      }
      drawLines(map, "guess-lines", lines);
      new maplibregl.Marker({ element: pinElement({ answer: true }) }).setLngLat(truth).addTo(map);
      // Keep every pin below the name at the top. Pins close together: zoom in as far as a city.
      const label = stage.querySelector(".sted-answer");
      const top = label ? label.getBoundingClientRect().bottom - el.getBoundingClientRect().top + 70 : 90;
      map.fitBounds(bounds, {
        padding: { top: Math.max(90, top), bottom: 90, left: 90, right: 90 },
        maxZoom: Object.keys(pins).length ? 11 : 5,
        duration: 0,
      });
    });
  } catch (err) {
    el.innerHTML = `<p class="stage-text">${escape(err.message)}</p>`;
  }
}

// The countdown, and the end of the round when time is up or everyone has pressed Tjek.
function tickSted() {
  const st = game.sted;
  const timer = stage.querySelector(".sted-timer");
  if (!st || st.status !== "open" || !timer) return;
  const left = secondsLeft(st, serverNow());
  timer.textContent = st.endsAt ? left : `${left} (pause)`;
  timer.classList.toggle("hurry", Boolean(st.endsAt) && left <= 5);
}

let finishing = null;
async function finishSted() {
  const st = game.sted;
  if (!st || st.status !== "open" || !st.endsAt || !gameCode || placeSecret?.key !== st.key) return;
  const pins = game.pins?.[st.key] || {};
  const ids = Object.keys(players());
  const allDone = ids.length > 0 && ids.every((id) => pins[id]?.done);
  if ((!allDone && serverNow() < st.endsAt + GRACE_MS + 300) || finishing === st.key) return;
  finishing = st.key;
  const ranked = rankPins(game.pins?.[st.key], placeSecret);
  const results = {};
  const perTeam = {};
  for (const r of ranked) {
    results[r.id] = { km: r.km, rank: r.rank, points: r.points };
    const team = teamIdOf(r.id, game.teams, game.teamOf, players());
    if (team && r.points && !st.practice) perTeam[team] = (perTeam[team] || 0) + r.points;
  }
  const changes = {
    "sted/status": "revealed",
    "sted/endsAt": null,
    "sted/remaining": null,
    "sted/results": results,
    "sted/reveal": { name: placeSecret.name, note: placeSecret.note || "", lat: placeSecret.lat, lng: placeSecret.lng },
  };
  if (!st.practice) Object.assign(changes, newsItem(st.key, stedNews(placeSecret.name, ranked, Object.keys(players()))));
  for (const [team, points] of Object.entries(perTeam)) changes[`scores/${team}`] = increment(points);
  try {
    await update(ref(db, `games/${gameCode}`), changes);
  } catch (err) {
    console.warn("Kunne ikke vise destinationen", err);
    finishing = null;
  }
}

setInterval(() => {
  const s = { ...LOBBY_STATE, ...(game.state || {}) };
  if (s.phase !== "playing" || currentStep(s).type !== "sted") return;
  tickSted();
  finishSted();
}, 250);

// ---------- Hvad hører sammen? ----------
// The board is on the screen while everyone ties their strings on the phone. When all have
// pressed Tjek the screen counts down, checks every phone against the answer and draws the right strings.

function renderForbind(step) {
  const fb = shownRound("forbind");
  stage.className = "stage sted-stage forbind-stage";
  if (!fb) {
    stage.dataset.key = "";
    stage.className = "stage title-stage";
    stage.innerHTML = `
      <p class="stage-kicker">${step.chapter || ""}</p>
      <h2 class="stage-title">${step.title}</h2>
      <p class="stage-text">Træk en snor fra hver kasse til den, der hører til, på din telefon. Hver rigtig snor giver et halvt point.</p>`;
    statusEl.textContent = "Runden starter om lidt";
    return;
  }
  if (stage.dataset.key !== `forbind:${fb.key}`) {
    stage.dataset.key = `forbind:${fb.key}`;
    stage.innerHTML = `
      <div class="sted-main fb-main">${isPhotoBoard(fb) ? galleryHtml(fb) : boardHtml(fb)}</div>
      <aside class="sted-side">
        <header class="kendis-head">
          <p class="kendis-kicker"></p>
          <h2 class="kendis-title"></h2>
        </header>
        <p class="sted-timer" hidden></p>
        <ol class="sted-players"></ol>
      </aside>`;
    stage.querySelector(".fb-board")?.addEventListener("load", drawBoardAnswer, true);
  }
  const revealed = fb.status === "revealed";
  stage.querySelector(".kendis-kicker").textContent = roundLabel(fb, "Bræt");
  stage.querySelector(".kendis-title").textContent = fb.title || step.title;
  const timer = stage.querySelector(".sted-timer");
  timer.hidden = fb.status !== "countdown";
  timer.textContent = fb.countdown || "";

  const links = game.links?.[fb.key] || {};
  const people = CHARACTERS.filter((c) => players()[c.id]);
  const color = (id) => playingTeams(game.teams, game.teamOf, players()).find((t) => t.members.includes(id))?.color;
  const list = stage.querySelector(".sted-players");
  if (!revealed) {
    list.innerHTML = people
      .map((c) => {
        const done = Boolean(links[c.id]);
        return `
          <li class="sted-player paper${done ? " placed" : ""}" style="--team:${color(c.id) || "var(--frost)"}">
            <img src="${imageFor(c.id)}" alt="">
            <span class="sted-player-name">${c.name}</span>
            <span class="sted-player-note">${done ? "Færdig" : "I gang"}</span>
          </li>`;
      })
      .join("");
    statusEl.textContent = fb.status === "countdown" ? "Svaret kommer om lidt" : "Forbind kasserne på din telefon";
    drawStrings(stage.querySelector(".fb-board"), []);
    return;
  }

  const results = fb.results || {};
  list.innerHTML = people
    .map((c) => ({ c, r: results[c.id] }))
    .sort((a, b) => (b.r?.correct ?? -1) - (a.r?.correct ?? -1))
    .map(
      ({ c, r }) => `
        <li class="sted-player paper result${r?.points ? " scored" : ""}" style="--team:${color(c.id) || "var(--frost)"}">
          <span class="sted-rank"></span>
          <img src="${imageFor(c.id)}" alt="">
          <span class="sted-player-name">${c.name}</span>
          <span class="sted-player-note">${r ? `${r.correct} af ${r.total}` : "Ikke færdig"}</span>
          <span class="sted-points${fb.practice ? " void" : ""}">${r?.points ? `+${formatPoints(r.points)}` : ""}</span>
        </li>`,
    )
    .join("");
  statusEl.textContent = fb.practice ? "Sådan hænger det sammen. Prøverunden giver ingen point" : "Sådan hænger det sammen";
  drawBoardAnswer();
  labelGallery();
}

// The answer on a photo board: each photo gets a label with what is on it ("Madrid: Edificio
// Metrópolis"), or else the name it belongs with.
function labelGallery() {
  const fb = shownRound("forbind");
  if (fb?.status !== "revealed" || !fb.reveal?.pairs) return;
  stage.querySelectorAll(".fb-shot").forEach((shot) => {
    const caption = shot.querySelector("figcaption");
    const right = (fb.right || []).find((r) => r.id === fb.reveal.pairs[shot.dataset.id]);
    const text = fb.reveal.captions?.[shot.dataset.id] || right?.text || "";
    caption.textContent = text;
    caption.hidden = !text;
  });
}

function drawBoardAnswer() {
  const fb = shownRound("forbind");
  const board = stage.querySelector(".fb-board");
  if (!board || fb?.status !== "revealed" || !fb.reveal?.pairs) return;
  const animate = board.dataset.drawn !== fb.key;
  board.dataset.drawn = fb.key;
  drawStrings(
    board,
    Object.entries(fb.reveal.pairs).map(([left, right]) => ({ left, right, cls: animate ? "answer draw" : "answer" })),
  );
}
addEventListener("resize", () => {
  const board = stage.querySelector(".fb-board");
  if (board) board.dataset.drawn = shownRound("forbind")?.key || "";
  drawBoardAnswer();
});

// Everyone has pressed Tjek: count down.
function boardsDone() {
  const fb = game.forbind;
  const s = { ...LOBBY_STATE, ...(game.state || {}) };
  if (!fb || fb.status !== "open" || !gameCode || s.phase !== "playing" || currentStep(s).type !== "forbind") return;
  const people = Object.keys(players());
  const links = game.links?.[fb.key] || {};
  if (people.length && people.every((id) => links[id])) {
    update(ref(db, `games/${gameCode}/forbind`), { status: "countdown", countdown: FB_COUNTDOWN }).catch(() => {});
  }
}

let revealingBoard = null;
setInterval(async () => {
  const fb = game.forbind;
  const s = { ...LOBBY_STATE, ...(game.state || {}) };
  if (!fb || fb.status !== "countdown" || s.paused || !gameCode) return;
  if (s.phase !== "playing" || currentStep(s).type !== "forbind") return;
  if (fb.countdown > 1) return update(ref(db, `games/${gameCode}/forbind`), { countdown: fb.countdown - 1 }).catch(() => {});
  if (boardSecret?.key !== fb.key || revealingBoard === fb.key) return;
  revealingBoard = fb.key;
  const results = {};
  const perTeam = {};
  // What was sent with Tjek, or else the strings tied so far (the admin showed the answer early).
  const sent = game.links?.[fb.key] || {};
  const drafts = game.drafts?.[fb.key] || {};
  for (const id of new Set([...Object.keys(sent), ...Object.keys(drafts)])) {
    const pairs = sent[id]?.pairs || drafts[id]?.pairs;
    if (!pairs) continue;
    const r = score(pairs, boardSecret.answer);
    if (!sent[id]) r.unsent = true;
    results[id] = r;
    const team = teamIdOf(id, game.teams, game.teamOf, players());
    if (team && r.points && !fb.practice) perTeam[team] = (perTeam[team] || 0) + r.points;
  }
  const changes = {
    "forbind/status": "revealed",
    "forbind/countdown": 0,
    "forbind/results": results,
    "forbind/reveal": { pairs: boardSecret.answer, captions: boardSecret.captions || null },
  };
  if (!fb.practice) Object.assign(changes, newsItem(fb.key, forbindNews(fb.title || "brættet", results)));
  for (const [team, points] of Object.entries(perTeam)) changes[`scores/${team}`] = increment(points);
  try {
    await update(ref(db, `games/${gameCode}`), changes);
  } catch (err) {
    console.warn("Kunne ikke vise svaret på brættet", err);
    revealingBoard = null;
  }
}, 1000);

// ---------- The Big Christmas Race ----------
// A rope for every player. A right answer on the phone and their card climbs one knot; a wrong one
// shakes it and locks it for a few seconds. The questions are only on the phones. The screen judges
// the answers and ends the race when everyone but the last one is at the top.

let raceSecret = null;

function renderRace(step) {
  const r = shownRound("race");
  if (!r) {
    stage.dataset.key = "";
    stage.className = "stage title-stage";
    stage.innerHTML = `
      <p class="stage-kicker">${step.chapter || ""}</p>
      <h2 class="stage-title">${step.title}</h2>
      <p class="stage-text">Svar rigtigt på telefonen, og klatr op ad din snor. Først til toppen vinder.</p>`;
    statusEl.textContent = "Løbet starter om lidt";
    return;
  }
  const people = CHARACTERS.filter((c) => players()[c.id] || r.results?.[c.id]);
  const count = r.count || r.questions?.length || 1;
  const key = `race:${r.key}:${people.map((c) => c.id).join(",")}`;
  const color = (id) => playingTeams(game.teams, game.teamOf, players()).find((t) => t.members.includes(id))?.color;
  if (stage.dataset.key !== key) {
    stage.dataset.key = key;
    stage.className = "stage race-stage";
    stage.innerHTML = `
      <header class="race-head">
        <p class="kendis-kicker"></p>
        <h2 class="kendis-title">${escape(r.title || step.title)}</h2>
      </header>
      <p class="race-goal paper">Mål</p>
      <ol class="race-lanes" style="--n:${people.length};--count:${count}">
        ${people
          .map(
            (c) => `
          <li class="lane" data-id="${c.id}" style="--team:${color(c.id) || "var(--papir)"};--at:0">
            <span class="rope" aria-hidden="true">${Array.from({ length: count + 1 }, (_, i) => `<i style="--i:${i}"></i>`).join("")}</span>
            <div class="climber">
              <div class="climber-card paper">
                <img src="${imageFor(c.id)}" alt="">
                <span class="climber-name">${c.name}</span>
                <span class="climber-lock" hidden></span>
              </div>
              <span class="climber-place paper" hidden></span>
              <span class="climber-pop" hidden></span>
            </div>
          </li>`,
          )
          .join("")}
      </ol>`;
  }
  stage.querySelector(".kendis-kicker").textContent = roundLabel(r, "Løb");
  const racers = game.racers?.[r.key] || {};
  const over = r.status === "revealed";
  const places = over ? null : racePlaces(racers, people.map((c) => c.id));
  for (const lane of stage.querySelectorAll(".lane")) {
    const id = lane.dataset.id;
    const me = racers[id] || {};
    const step = Math.min(me.step || 0, count);
    const wrong = me.wrong || 0;
    // Animate only what changed since the last time this lane was drawn, not what was there already.
    const seen = lane.dataset.seen ? JSON.parse(lane.dataset.seen) : null;
    if (seen && step > seen.step) popLane(lane, "right", "Rigtigt!");
    else if (seen && step === seen.step && wrong > seen.wrong) popLane(lane, "wrong", `${PENALTY_SECONDS} sek.`);
    lane.style.setProperty("--at", step / count);
    lane.classList.toggle("done", Boolean(me.doneAt));
    if (seen && me.doneAt && !seen.done) playSound("effekter/magi.mp3");
    lane.dataset.seen = JSON.stringify({ step, wrong, done: Boolean(me.doneAt) });

    const result = over ? r.results?.[id] : places.find((p) => p.id === id);
    const place = lane.querySelector(".climber-place");
    place.hidden = !(over || me.doneAt);
    if (result) {
      const won = over && !r.practice && result.points ? ` <b>+${formatPoints(result.points)}</b>` : "";
      place.innerHTML = `${result.place}.${won}`;
    }
  }
  tickRace();

  const done = people.filter((c) => racers[c.id]?.doneAt).length;
  statusEl.textContent = over
    ? r.practice
      ? "Prøveløbet er slut. Det giver ingen point"
      : "Løbet er slut"
    : done
      ? `${done} af ${people.length} er i mål. Løbet slutter, når kun én mangler`
      : "Svar på telefonen. Først til toppen vinder";
}

// A sticker by the card: "Rigtigt!" and a hop, or the penalty and a shake.
function popLane(lane, kind, text) {
  const card = lane.querySelector(".climber");
  const pop = lane.querySelector(".climber-pop");
  pop.textContent = text;
  pop.className = `climber-pop paper ${kind}`;
  pop.hidden = false;
  card.classList.remove("hop", "shake");
  void card.offsetWidth;
  card.classList.add(kind === "right" ? "hop" : "shake");
  clearTimeout(pop.timer);
  pop.timer = setTimeout(() => (pop.hidden = true), 2200);
}

// The penalty counts down on the card.
function tickRace() {
  const r = shownRound("race");
  if (!r || !stage.classList.contains("race-stage")) return;
  const racers = game.racers?.[r.key] || {};
  for (const lane of stage.querySelectorAll(".lane")) {
    const left = Math.ceil(((racers[lane.dataset.id]?.lockedUntil || 0) - serverNow()) / 1000);
    const lock = lane.querySelector(".climber-lock");
    const locked = r.status === "open" && left > 0;
    lock.hidden = !locked;
    if (locked && lock.textContent !== String(left)) lock.textContent = left;
    lane.classList.toggle("locked", locked);
  }
}
setInterval(tickRace, 250);

// Judge the latest answer from every phone. Runs on the big screen only.
const raceJudged = new Set();
let finishingRace = null;
async function judgeRace() {
  const r = game.race;
  const s = { ...LOBBY_STATE, ...(game.state || {}) };
  if (!r || r.status !== "open" || !gameCode || raceSecret?.key !== r.key) return;
  const tries = game.raceTries?.[r.key] || {};
  const racers = game.racers?.[r.key] || {};
  const count = raceSecret.answers?.length || 0;
  const changes = {};
  for (const [id, t] of Object.entries(tries)) {
    const me = racers[id] || {};
    const step = me.step || 0;
    const wrong = me.wrong || 0;
    if (me.doneAt || t.q !== step || t.n !== wrong + 1) continue;
    const tag = `${r.key}/${id}/${t.q}/${t.n}`;
    const answer = raceSecret.answers[step];
    if (raceJudged.has(tag) || !answer) continue;
    raceJudged.add(tag);
    const picked = t.n > TYPED_TRIES;
    const base = `racers/${r.key}/${id}`;
    if (raceIsRight(t.text, answer, picked)) {
      const next = step + 1;
      changes[base] = { step: next, wrong: 0, lastAt: t.at, ...(next >= count ? { doneAt: t.at } : {}) };
    } else {
      changes[base] = {
        step,
        wrong: wrong + 1,
        lockedUntil: t.at + PENALTY_SECONDS * 1000,
        lastAt: me.lastAt || null,
        options: wrong + 1 >= TYPED_TRIES ? answer.options || null : null,
        out: picked ? [...(me.out || []), t.text] : null,
      };
    }
  }
  if (Object.keys(changes).length) {
    try {
      await update(ref(db, `games/${gameCode}`), changes);
    } catch (err) {
      console.warn("Kunne ikke dømme svarene i løbet", err);
      Object.keys(changes).forEach((path) => {
        const id = path.split("/")[2];
        raceJudged.delete(`${r.key}/${id}/${tries[id].q}/${tries[id].n}`);
      });
    }
    return; // the update comes back as a new snapshot, which checks whether the race is over
  }

  // Over: everyone but the last one is at the top, or the admin stopped it.
  const ids = Object.keys(players());
  if (s.phase !== "playing" || currentStep(s).type !== "race" || finishingRace === r.key) return;
  if (!r.stopped && !raceOver(racers, ids)) return;
  finishingRace = r.key;
  const places = racePlaces(racers, ids);
  const results = Object.fromEntries(places.map((p) => [p.id, { place: p.place, points: p.points, step: p.step, done: p.done }]));
  const update_ = { "race/status": "revealed", "race/results": results };
  if (!r.practice) {
    for (const p of places) {
      const team = teamIdOf(p.id, game.teams, game.teamOf, players());
      if (team && p.points) update_[`scores/${team}`] = increment(p.points);
    }
    Object.assign(update_, newsItem(r.key, raceNews(places, count)));
  }
  try {
    await update(ref(db, `games/${gameCode}`), update_);
  } catch (err) {
    console.warn("Kunne ikke afslutte løbet", err);
    finishingRace = null;
  }
}

// ---------- Pakkeleg ----------
// The admin can put a gift at stake in a round. The screen says so when the round starts, hands
// the gift to the round's winner when the answer is shown, and counts the gifts at the finale.

const GIFT_TYPES = ["kendis", "sted", "forbind", "race"];
const GIFT_HOW = {
  kendis: "Det hurtigste rigtige gæt tager den.",
  sted: "Den, der kommer tættest på, tager den.",
  forbind: "Flest rigtige snore tager den. Er I lige, vinder den hurtigste.",
  race: "Vinderen af løbet tager den.",
};

const giftTags = (t) =>
  t.gifts?.length ? `<span class="gift-tags" aria-label="Gaver: ${t.gifts.map((g) => g.name).join(", ")}">${t.gifts.map((g) => giftArt(g)).join("")}</span>` : "";

// In the footer while a round with a gift is being played.
function renderGiftChip(type) {
  const round = GIFT_TYPES.includes(type) ? shownRound(type) : null;
  const gift = giftById(round?.gift);
  const live = gift && !round.giftDone && !round.practice;
  giftChip.hidden = !live;
  if (live) giftChip.innerHTML = `${giftArt(gift)} Der spilles om ${giftLabel(gift)}`;
}

// The big moments: a gift is at stake, and a gift changes hands. Shown once each; what was already
// there when the screen opened is not shown again.
const giftMoments = new Set();
let giftQueue = Promise.resolve();
function announceGifts(first) {
  for (const type of GIFT_TYPES) {
    const round = game[type];
    const gift = giftById(round?.gift);
    if (!gift || round.practice) continue;
    const start = `${round.key}:${gift.id}:start`;
    const done = `${round.key}:${gift.id}:done`;
    if (!giftMoments.has(start)) {
      giftMoments.add(start);
      if (!first && round.status === "open" && !round.giftDone) {
        showGiftMoment(`
          ${giftArt(gift, "big")}
          <p class="gift-kicker">Pakkeleg</p>
          <h2 class="gift-title">Der spilles om ${giftLabel(gift)}</h2>
          <p class="gift-text">${GIFT_HOW[type]} Den giver ${gift.points} point til sidst.</p>`, 0);
      }
    }
    if (round.giftDone && !giftMoments.has(done)) {
      giftMoments.add(done);
      if (first) continue;
      const who = round.giftWinner;
      const from = round.giftFrom;
      const kept = Boolean(who && round.giftKept);
      const title = !who
        ? `Ingen vandt ${giftLabel(gift)}`
        : kept
          ? `${nameOf(who)} beholder ${giftLabel(gift)}`
          : `${nameOf(who)} tager ${giftLabel(gift)}`;
      const text = !who
        ? "Den bliver, hvor den er."
        : from
          ? `Den er stjålet fra ${nameOf(from)}.`
          : kept
            ? "Ingen fik den stjålet."
            : `Den giver ${gift.points} point til sidst, hvis ${nameOf(who)} stadig har den.`;
      // After the answer has had a moment on the screen.
      showGiftMoment(`
        ${who ? `<img class="gift-face paper" src="${imageFor(who)}" alt="">` : ""}
        ${giftArt(gift, "big")}
        <h2 class="gift-title">${escape(title)}</h2>
        <p class="gift-text">${escape(text)}</p>`, 2500);
      if (who) setTimeout(() => playSound("effekter/jubel.mp3"), 2500);
    }
  }
}

function showGiftMoment(html, delay) {
  giftQueue = giftQueue.then(
    () =>
      new Promise((done) =>
        setTimeout(() => {
          giftShow.innerHTML = html;
          giftShow.hidden = false;
          setTimeout(() => {
            giftShow.hidden = true;
            done();
          }, 5000);
        }, delay),
      ),
  );
}

// Hand out the gift of every round that has just been revealed. Runs on the big screen only.
const giftsHanded = new Set();
function awardGifts() {
  if (!gameCode) return;
  for (const type of GIFT_TYPES) {
    const round = game[type];
    const gift = giftById(round?.gift);
    if (!gift || round.status !== "revealed" || round.giftDone || round.practice || giftsHanded.has(round.key)) continue;
    giftsHanded.add(round.key);
    const winner = giftWinner(type, round, game);
    const had = game.gifts?.[gift.id]?.holder || null;
    const changes = {
      [`${type}/giftDone`]: true,
      [`${type}/giftWinner`]: winner,
      [`${type}/giftFrom`]: winner && had && had !== winner ? had : null,
      [`${type}/giftKept`]: Boolean(winner && had === winner) || null,
    };
    if (winner) changes[`gifts/${gift.id}`] = { holder: winner, key: round.key, at: serverTimestamp() };
    const line = !winner
      ? null
      : had && had !== winner
        ? `${nameOf(winner)} stjal ${giftLabel(gift)} fra ${nameOf(had)}`
        : had === winner
          ? `${nameOf(winner)} beholdt ${giftLabel(gift)}`
          : `${nameOf(winner)} fik ${giftLabel(gift)}`;
    Object.assign(changes, newsItem(`gift-${round.key}`, line ? [line] : []));
    update(ref(db, `games/${gameCode}`), changes).catch((err) => {
      console.warn("Kunne ikke dele gaven ud", err);
      giftsHanded.delete(round.key);
    });
  }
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

startEl.querySelector("button").addEventListener("click", startScreen);

function startScreen() {
  audioOn = true;
  startEl.hidden = true;
  document.documentElement.requestFullscreen?.().catch(() => {});
  if (musicPath) music.play().catch(() => {});
}

// A new version was deployed: reload, and come back without the start button so the game stays
// on screen. Fullscreen (and on some browsers sound) needs a click, so the first click anywhere brings it back.
const RESUME_KEY = "tgcpg.screenResume";
watchVersion({ beforeReload: () => audioOn && sessionStorage.setItem(RESUME_KEY, "1") });
if (sessionStorage.getItem(RESUME_KEY)) {
  sessionStorage.removeItem(RESUME_KEY);
  audioOn = true;
  startEl.hidden = true;
  document.addEventListener("pointerdown", startScreen, { once: true });
}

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

function escape(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);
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
