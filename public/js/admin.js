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
import { DREJEBOG, LOBBY_STATE, sections } from "./drejebog.js?v=2";
import { rulesForStep } from "./regler.js?v=2";
import { numbering, roundLabel, roundName } from "./runde.js?v=2";
import { loadSounds, labelFor, MUSIC_GROUP } from "./sounds.js?v=2";
import { teamColor, teamList, playingTeams, teamIdOf, soloTeamId, nextFreeTeamId, nameOf, formatLabel, TEAM_IDS } from "./teams.js?v=2";
import { GUESSES, COUNTDOWN, pointsFor, clueLabel, progress } from "./kendis.js?v=2";
import { SECONDS, formatKm, secondsLeft } from "./sted.js?v=2";
import { COUNTDOWN as FB_COUNTDOWN, randomId, shuffle, formatPoints } from "./forbind.js?v=2";
import { racePlaces } from "./race.js?v=2";
import { GIFTS, giftById, giftLabel, giftArt } from "./gifts.js?v=2";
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
  increment,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";
import { watchVersion } from "./version.js?v=2";

watchVersion();

const { auth, db } = adminFirebase();
const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const GAME_KEY = "tgcpg.adminGame";

let code = null;
let games = [];
let game = {};
let unsubscribe = null;
let newTeamMax = 2;
let kendisser = null; // the people for "Kender du typen", from content/kendisser
let steder = null; // the places for "Hvor i verden?", from content/steder
let braetter = null; // the boards for "Hvad hører sammen?", from content/forbind
let races = null; // the races for "The Big Christmas Race", from content/race
let nextGift = ""; // the gift the admin has picked for the next round, until that round starts
let serverOffset = 0;
onValue(ref(db, ".info/serverTimeOffset"), (snap) => (serverOffset = snap.val() || 0));
const serverNow = () => Date.now() + serverOffset;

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

  watchGames();
  get(ref(db, "content/kendisser"))
    .then((snap) => {
      kendisser = toList(snap.val());
      renderControls();
    })
    .catch(() => (kendisser = []));
  get(ref(db, "content/steder"))
    .then((snap) => {
      steder = toList(snap.val());
      renderControls();
    })
    .catch(() => (steder = []));
  get(ref(db, "content/forbind"))
    .then((snap) => {
      const value = snap.val();
      braetter = (Array.isArray(value) ? value : Object.values(value || {})).filter((b) => b?.pairs?.length);
      renderControls();
    })
    .catch(() => (braetter = []));
  get(ref(db, "content/race"))
    .then((snap) => {
      const value = snap.val();
      races = (Array.isArray(value) ? value : Object.values(value || {})).filter((r) => r?.questions?.length);
      renderControls();
    })
    .catch(() => (races = []));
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
    <header class="page-head brand-head">
      <svg class="brand-heart" aria-hidden="true"><use href="#hjerte"/></svg>
      <p class="game-name">The Great Christmas Party Game</p>
      <h1>${title}</h1>
    </header>
    <p class="lede">${text}</p>
    <div class="stack">${extra}</div>`;
}

// ---------- Games ----------

// The list of games stays live: games the screens create (or the admin deletes) show up at once.
let skeletonShown = false;
function watchGames() {
  onValue(
    query(ref(db, "games"), orderByChild("meta/createdAt"), limitToLast(30)),
    (snap) => {
      const list = [];
      snap.forEach((child) => {
        const val = child.val() || {};
        if (val.meta) {
          list.push({
            code: child.key,
            createdAt: val.meta.createdAt || 0,
            players: Object.keys(val.players || {}).length,
            screen: Boolean(val.screen),
          });
        }
      });
      games = list.sort((a, b) => b.createdAt - a.createdAt);

      if (!games.length) {
        skeletonShown = false;
        unsubscribe?.();
        code = null;
        return renderMessage(
          "Intet spil endnu",
          "Åbn storskærmen på /screen. Den opretter et spil, som du så kan styre herfra.",
        );
      }
      if (!skeletonShown) {
        skeletonShown = true;
        renderSkeleton();
        return openGame(pickGame(read(GAME_KEY)));
      }
      const current = games.find((g) => g.code === code);
      // The game was deleted, or a screen just made a new game while this one has no screen and nobody in it.
      if (!current || (!current.screen && !current.players && games.some((g) => g.screen))) {
        return openGame(pickGame(null));
      }
      renderGameBar();
      renderGameList();
    },
    (err) => renderMessage("Kan ikke hente spil", describeError(err)),
  );
}

// The game to show: the remembered one if its screen is on, else the newest with a screen on.
function pickGame(saved) {
  const withScreen = games.filter((g) => g.screen);
  if (withScreen.some((g) => g.code === saved)) return saved;
  if (withScreen.length) return withScreen[0].code;
  return games.some((g) => g.code === saved) ? saved : games[0].code;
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
      <svg class="brand-heart" aria-hidden="true"><use href="#hjerte"/></svg>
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
        }${g.screen ? ", storskærm tændt" : ""}${g.code === code ? " (styres nu)" : ""}</span>
        <button class="text-button danger" data-action="delete-game" data-id="${g.code}"
          aria-label="Slet spil ${g.code}">Slet</button>
      </li>`,
    )
    .join("");
}

function renderGameBar() {
  const options = games
    .map(
      (g) =>
        `<option value="${g.code}" ${g.code === code ? "selected" : ""}>Spil ${g.code}${g.screen ? " (storskærm tændt)" : ""}</option>`,
    )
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
        rulesForStep(s.step) && step.type !== "rules"
          ? `<button class="toggle wide ${s.showRules ? "on" : ""}" data-action="rules" aria-pressed="${s.showRules}">
               ${s.showRules ? "Skjul reglerne" : "Vis reglerne"}</button>`
          : ""
      }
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
    ${step.type === "kendis" ? kendisControls() + giftControls("kendis") + roundList("kendis", kendisser, "Type", (x) => x.name) : ""}
    ${step.type === "sted" ? stedControls() + giftControls("sted") + roundList("sted", steder, "Destination", (x) => x.name) : ""}
    ${step.type === "forbind" ? forbindControls() + giftControls("forbind") + roundList("forbind", braetter, "Bræt", (x) => x.title) : ""}
    ${step.type === "race" ? raceControls() + giftControls("race") + roundList("race", races, "Løb", (x) => x.title) : ""}
    ${chapterNav(s.step)}
    <div class="text-actions">
      <button class="text-button" data-action="lobby">Tilbage til lobbyen</button>
      <button class="text-button" data-action="new-game">Nyt spil med samme spillere</button>
    </div>`;
}

// Every chapter, with a way to jump straight to it or skip the one that is on now.
// Starting another round while one is still being played stops that one; it gives no points.
function okToSkip(type, index) {
  const current = game[type];
  if (!current || current.index === index || current.status === "revealed") return true;
  return confirm("Runden, der er i gang, bliver stoppet uden point. Start den anden runde alligevel?");
}

// Every round of the chapter. A round that has been played can be shown again on the big screen,
// just to look at: the answers and points stay as they are. One not played yet can be started,
// so a round can be skipped.
function roundList(type, items, noun, nameOf) {
  if (!items?.length || !game.state) return "";
  const current = game[type];
  const saved = game.history?.[type] || {};
  const review = state().review;
  const running = current && current.status !== "revealed";
  const rows = items
    .map((item, i) => {
      const label = roundLabel({ ...numbering(items, i), index: i }, noun);
      const isNow = current?.index === i;
      const shown = review?.type === type && review.index === i;
      let action;
      if (isNow) action = `<span class="chapter-now">${shown ? "Vises igen" : "Nu"}</span>`;
      else if (saved[i])
        action = `<button class="text-button" data-action="review" data-path="${type}" data-id="${i}" ${running ? "disabled" : ""}>
          ${shown ? "Skjul igen" : "Vis igen"}</button>`;
      else action = `<button class="text-button" data-action="${type}-start" data-id="${i}">Start</button>`;
      return `
        <li class="chapter-row${isNow || shown ? " current" : ""}">
          <span>${escape(label)}: ${escape(nameOf(item) || "")}${saved[i] && !isNow ? ' <span class="round-done">Spillet</span>' : ""}</span>
          ${action}
        </li>`;
    })
    .join("");
  return `
    <div class="chapter-nav">
      <h3>Alle runder i kapitlet</h3>
      <ol class="chapter-list">${rows}</ol>
      <p class="small">${
        running
          ? "Vis igen virker, når runden, der er i gang, er afsluttet."
          : "Vis igen viser runden på storskærmen igen. Svar og point bliver ikke ændret."
      }</p>
    </div>`;
}

function chapterNav(current) {
  const list = sections();
  const here = list.findIndex((p) => current >= p.start && current <= p.end);
  const nextPart = list[here + 1];
  const skip =
    list[here]?.chapter && nextPart
      ? `<button class="secondary" data-action="goto" data-step="${nextPart.start}">Spring ${escape(
          list[here].chapter,
        )} over</button>`
      : "";
  return `
    <div class="chapter-nav">
      <h3>Kapitler</h3>
      <ol class="chapter-list">
        ${list
          .map(
            (p, i) => `
          <li class="chapter-row${i === here ? " current" : ""}">
            <span>${escape(p.label)}</span>
            ${
              i === here
                ? `<span class="chapter-now">Nu${p.end > p.start ? `, del ${current - p.start + 1} af ${p.end - p.start + 1}` : ""}</span>`
                : `<button class="text-button" data-action="goto" data-step="${p.start}"
                     aria-label="Gå til ${escape(p.label)}">Gå hertil</button>`
            }
          </li>`,
          )
          .join("")}
      </ol>
      ${skip}
    </div>`;
}

// Leaving a round that is still running needs a yes: the round stays where it is until someone comes back.
function okToLeave(target) {
  const s = state();
  if (target === s.step) return false;
  const type = DREJEBOG[s.step]?.type;
  const running =
    (type === "kendis" && ["open", "countdown"].includes(game.kendis?.status)) ||
    (type === "sted" && game.sted?.status === "open") ||
    (type === "forbind" && ["open", "countdown"].includes(game.forbind?.status)) ||
    (type === "race" && game.race?.status === "open");
  return !running || confirm("Runden er ikke færdig endnu. Gå videre alligevel? Den står og venter, til I kommer tilbage.");
}

// ---------- Kender du typen ----------

function kendisControls() {
  if (!game.state) return "";
  if (kendisser === null) return '<div class="kendis-admin"><p class="small">Henter typerne …</p></div>';
  if (!kendisser.length) {
    return `<div class="kendis-admin"><p class="small">Der er ingen typer endnu. De ligger i databasen under
      content/kendisser.</p></div>`;
  }
  const k = game.kendis;
  if (!k) {
    return `
      <div class="kendis-admin">
        <p class="phase-detail">${roundLabel({ ...numbering(kendisser, 0), index: 0 }, "Type")}: <strong>${escape(kendisser[0].name)}</strong></p>
        <button class="primary big" data-action="kendis-start" data-id="0">Start ${roundName(kendisser, 0, "type")}</button>
      </div>`;
  }

  const item = kendisser[k.index] || {};
  const clues = item.clues || [];
  const nextIndex = k.index + 1;
  let actions = "";
  if (k.status === "open") {
    // The answer only comes when every team is done: right, or out of guesses.
    const waiting = playingTeams(game.teams, game.teamOf, game.players)
      .map((t) => ({ t, p: progress(t.id, k, game.guesses, game.verdicts) }))
      .filter(({ p }) => !p.done);
    const allClues = k.clue >= clues.length;
    actions = waiting.length
      ? `
        <button class="primary big" data-action="kendis-clue" ${allClues ? "disabled" : ""}>
          ${allClues ? "Alle ledetråde er vist" : `Vis ledetråd ${k.clue + 1}`}</button>
        <p class="small">Venter på ${waiting
          .map(({ t, p }) => `${escape(t.name)} (${p.pending ? "tjekker" : `${p.left} gæt tilbage`})`)
          .join(", ")}. Svaret vises først, når alle hold har gættet rigtigt eller brugt deres ${GUESSES} gæt.</p>
        <button class="text-button danger" data-action="kendis-force">Vis svaret nu alligevel</button>`
      : `
        <p class="small">Alle hold har gættet. Storskærmen starter nedtællingen.</p>
        <button class="secondary" data-action="kendis-countdown">Start nedtælling</button>`;
  } else if (k.status === "countdown") {
    actions = `
      <p class="phase">${state().paused ? "Nedtælling på pause" : `Svaret kommer om ${k.countdown}`}</p>
      <button class="secondary" data-action="kendis-reveal">Vis svaret nu</button>`;
  } else if (nextIndex < kendisser.length) {
    actions = `
      <button class="primary big" data-action="kendis-start" data-id="${nextIndex}">Start ${roundName(kendisser, nextIndex, "type")}</button>
      <p class="small">Næste er ${escape(kendisser[nextIndex].name)}.</p>`;
  } else {
    actions = '<p class="small">Det var den sidste type. Tryk Næste for at gå videre.</p>';
  }

  const teams = playingTeams(game.teams, game.teamOf, game.players).map((t) => {
    const p = progress(t.id, k, game.guesses, game.verdicts);
    const rows = p.list
      .map((g) => {
        const verdict = g.verdict ? (g.verdict.ok ? `Rigtigt, ${formatPoints(g.verdict.points)} point` : "Forkert") : "Tjekker";
        const approve =
          g.verdict && !g.verdict.ok && !p.right
            ? `<button class="text-button" data-action="kendis-approve" data-id="${t.id}" data-n="${g.n}">Godkend</button>`
            : "";
        return `
          <li class="admin-guess ${g.verdict ? (g.verdict.ok ? "right" : "wrong") : "pending"}">
            <span class="admin-guess-text">${escape(g.text)}</span>
            <span class="admin-guess-meta">${nameOf(g.by)}, ${clueLabel(g.clue)}. ${verdict}</span>
            ${approve}
          </li>`;
      })
      .join("");
    const state = p.right ? "Gættet" : p.done ? "Ingen gæt tilbage" : `${p.left} gæt tilbage`;
    return `
      <div class="admin-guesses" style="--team:${t.color}">
        <p class="admin-guesses-head"><span>${teamLabel(t)}</span><span class="count">${state}</span></p>
        ${rows ? `<ul>${rows}</ul>` : ""}
      </div>`;
  });

  return `
    <div class="kendis-admin">
      <div class="kendis-answer">
        ${item.image ? `<img src="${escape(item.image)}" alt="">` : ""}
        <div>
          <p class="small">${roundLabel(k, "Type")}${k.practice ? ". Pointene tæller ikke" : ""}</p>
          <p class="kendis-answer-name">${escape(item.name || "")}</p>
          ${item.aliases?.length ? `<p class="small">Godtager også: ${item.aliases.map(escape).join(", ")}</p>` : ""}
          ${item.hint ? `<p class="small">Vises for alle: ${escape(item.hint)}</p>` : ""}
        </div>
      </div>
      <ol class="admin-clues">
        ${clues
          .map(
            (c, i) => `<li class="${i < k.clue ? "shown" : ""}"><span class="clue-no">Ledetråd ${i + 1}, derefter ${formatPoints(pointsFor(i + 1))} point</span>
              ${escape(c)}</li>`,
          )
          .join("")}
      </ol>
      ${actions}
      ${teams.join("")}
      <button class="text-button" data-action="kendis-start" data-id="${k.index}">Start typen forfra</button>
    </div>`;
}

async function startKendis(index) {
  const item = kendisser[index];
  if (!item) return;
  const k = game.kendis;
  // A fresh key per start, so old guesses never count.
  const key = `${index}-${Date.now().toString(36)}`;
  if (k && k.index === index) {
    if (!confirm("Start typen forfra? Gættene bliver slettet, og pointene fra den bliver trukket fra igen.")) return;
    const undo = { [`guesses/${k.key}`]: null, [`verdicts/${k.key}`]: null, [`history/kendis/${index}`]: null, ...undoGift(k) };
    for (const [team, list] of Object.entries(game.verdicts?.[k.key] || {})) {
      const points = Object.values(list).reduce((sum, v) => sum + (v.ok ? v.points : 0), 0);
      if (points && !k.practice) undo[`scores/${team}`] = increment(-points);
    }
    await update(ref(db, `games/${code}`), undo);
  }
  await set(ref(db, `secrets/${code}/kendis`), {
    key,
    name: item.name,
    aliases: item.aliases || [],
    image: item.image || "",
    clues: item.clues || [],
  });
  await set(ref(db, `games/${code}/kendis`), {
    key,
    index,
    ...numbering(kendisser, index),
    clue: 0, // the blurred picture first; the admin shows the clues one at a time
    clueCount: (item.clues || []).length,
    hint: item.hint || null,
    clues: [],
    status: "open",
    gift: takeGift(kendisser, index, k),
  });
}

function toList(value) {
  if (!value) return [];
  return (Array.isArray(value) ? value : Object.values(value)).filter((x) => x && x.name);
}

// ---------- Hvor i verden? ----------

function stedControls() {
  if (!game.state) return "";
  if (steder === null) return '<div class="kendis-admin"><p class="small">Henter destinationerne …</p></div>';
  if (!steder.length) {
    return `<div class="kendis-admin"><p class="small">Der er ingen destinationer endnu. De ligger i databasen under
      content/steder.</p></div>`;
  }
  const st = game.sted;
  if (!st) {
    return `
      <div class="kendis-admin">
        <p class="phase-detail">${roundLabel({ ...numbering(steder, 0), index: 0 }, "Destination")}: <strong>${escape(steder[0].name)}</strong></p>
        <button class="primary big" data-action="sted-start" data-id="0">Start ${roundName(steder, 0, "destination")}</button>
        <p class="small">Billedet kommer på storskærmen, og de ${SECONDS} sekunder starter med det samme.</p>
      </div>`;
  }

  const item = steder[st.index] || {};
  const nextIndex = st.index + 1;
  const people = joinedPlayers();
  const pins = game.pins?.[st.key] || {};
  let body = "";
  if (st.status === "open") {
    const missing = people.filter((c) => !pins[c.id]);
    const done = people.filter((c) => pins[c.id]?.done);
    body = `
      <p class="phase" id="admin-timer">${timerText(st)}</p>
      <p class="small">${people.length - missing.length} af ${people.length} har sat en nål, ${done.length} har trykket Tjek.${
        missing.length ? ` Mangler: ${namesListOf(missing)}.` : ""
      }</p>
      <button class="text-button danger" data-action="sted-stop">Stop tiden nu</button>`;
  } else {
    const results = st.results || {};
    const rows = people
      .map((c) => ({ c, r: results[c.id] }))
      .sort((a, b) => (a.r?.rank ?? 99) - (b.r?.rank ?? 99))
      .map(
        ({ c, r }) => `
          <li class="admin-guess ${r?.points ? "right" : ""}">
            <span class="admin-guess-text">${r ? `${r.rank}. ` : ""}${c.name}</span>
            <span class="admin-guess-meta">${r ? `${formatKm(r.km)}, ${r.points} point` : "Ingen nål"}</span>
          </li>`,
      )
      .join("");
    body = `
      <div class="admin-guesses"><ul>${rows}</ul></div>
      ${
        nextIndex < steder.length
          ? `<button class="primary big" data-action="sted-start" data-id="${nextIndex}">Start ${roundName(steder, nextIndex, "destination")}</button>
             <p class="small">Næste er ${escape(steder[nextIndex].name)}.</p>`
          : '<p class="small">Det var den sidste destination. Tryk Næste for at gå videre.</p>'
      }`;
  }
  return `
    <div class="kendis-admin">
      <div class="kendis-answer">
        ${item.image ? `<img src="${escape(item.image)}" alt="">` : ""}
        <div>
          <p class="small">${roundLabel(st, "Destination")}${st.practice ? ". Pointene tæller ikke" : ""}</p>
          <p class="kendis-answer-name">${escape(item.name || "")}</p>
          ${item.note ? `<p class="small">${escape(item.note)}</p>` : ""}
        </div>
      </div>
      ${body}
      <button class="text-button" data-action="sted-start" data-id="${st.index}">Start destinationen forfra</button>
    </div>`;
}

function timerText(st) {
  const left = secondsLeft(st, serverNow());
  if (!st.endsAt) return `${left} sekunder tilbage (pause)`;
  return left > 0 ? `${left} sekunder tilbage` : "Tiden er gået";
}
setInterval(() => {
  const el = document.getElementById("admin-timer");
  if (el && game.sted?.status === "open") el.textContent = timerText(game.sted);
}, 500);

async function startSted(index) {
  const item = steder[index];
  if (!item) return;
  const st = game.sted;
  if (st && st.index === index) {
    if (!confirm("Start destinationen forfra? Nålene bliver slettet, og pointene fra den bliver trukket fra igen.")) return;
    const undo = { [`pins/${st.key}`]: null, [`history/sted/${index}`]: null, ...undoGift(st) };
    const perTeam = {};
    for (const [id, r] of Object.entries(st.results || {})) {
      const team = teamIdOf(id, game.teams, game.teamOf, game.players);
      if (team && r.points && !st.practice) perTeam[team] = (perTeam[team] || 0) + r.points;
    }
    for (const [team, points] of Object.entries(perTeam)) undo[`scores/${team}`] = increment(-points);
    await update(ref(db, `games/${code}`), undo);
  }
  const key = `${index}-${Date.now().toString(36)}`;
  await set(ref(db, `secrets/${code}/sted`), {
    key,
    name: item.name,
    note: item.note || "",
    lat: item.lat,
    lng: item.lng,
    sameWithin: item.sameWithin || null,
  });
  await set(ref(db, `games/${code}/sted`), {
    key,
    index,
    ...numbering(steder, index),
    image: item.image || "",
    sameWithin: item.sameWithin || null,
    status: "open",
    endsAt: serverNow() + SECONDS * 1000,
    gift: takeGift(steder, index, st),
  });
}

// ---------- Hvad hører sammen? ----------

const fbLabel = (item = {}) =>
  `${item.image ? `<img class="fb-thumb" src="${escape(item.image)}" alt="">` : ""}${escape(item.text || "")}`;

function forbindControls() {
  if (!game.state) return "";
  if (braetter === null) return '<div class="kendis-admin"><p class="small">Henter brætterne …</p></div>';
  if (!braetter.length) {
    return `<div class="kendis-admin"><p class="small">Der er ingen brætter endnu. De ligger i databasen under
      content/forbind.</p></div>`;
  }
  const fb = game.forbind;
  if (!fb) {
    return `
      <div class="kendis-admin">
        <p class="phase-detail">${roundLabel({ ...numbering(braetter, 0), index: 0 }, "Bræt")}: <strong>${escape(braetter[0].title || "")}</strong></p>
        <button class="primary big" data-action="forbind-start" data-id="0">Start ${roundName(braetter, 0, "bræt")}</button>
        <p class="small">Kasserne kommer på storskærmen og telefonerne. Svaret vises, når alle har trykket Tjek.</p>
      </div>`;
  }

  const item = braetter[fb.index] || { pairs: [] };
  const nextIndex = fb.index + 1;
  const people = joinedPlayers();
  const links = game.links?.[fb.key] || {};
  let body = "";
  if (fb.status === "open") {
    const missing = people.filter((c) => !links[c.id]);
    body = `
      <p class="small">${people.length - missing.length} af ${people.length} har trykket Tjek.${
        missing.length ? ` Mangler: ${namesListOf(missing)}.` : ""
      }</p>
      <button class="text-button danger" data-action="forbind-force">Vis svaret nu alligevel</button>`;
  } else if (fb.status === "countdown") {
    body = `<p class="phase">${state().paused ? "Nedtælling på pause" : `Svaret kommer om ${fb.countdown}`}</p>`;
  } else {
    const results = fb.results || {};
    const rows = people
      .map((c) => ({ c, r: results[c.id] }))
      .sort((a, b) => (b.r?.correct ?? -1) - (a.r?.correct ?? -1))
      .map(
        ({ c, r }) => `
          <li class="admin-guess ${r?.points ? "right" : ""}">
            <span class="admin-guess-text">${c.name}</span>
            <span class="admin-guess-meta">${
              r ? `${r.correct} af ${r.total} rigtige, ${formatPoints(r.points)} point${r.unsent ? " (ikke sendt)" : ""}` : "Ingen snore"
            }</span>
          </li>`,
      )
      .join("");
    body = `
      <div class="admin-guesses"><ul>${rows}</ul></div>
      ${
        nextIndex < braetter.length
          ? `<button class="primary big" data-action="forbind-start" data-id="${nextIndex}">Start ${roundName(braetter, nextIndex, "bræt")}</button>
             <p class="small">Næste er ${escape(braetter[nextIndex].title || "")}.</p>`
          : '<p class="small">Det var det sidste bræt. Tryk Næste for at gå videre.</p>'
      }`;
  }
  return `
    <div class="kendis-admin">
      <p class="small">${roundLabel(fb, "Bræt")}${fb.practice ? ". Pointene tæller ikke" : ""}</p>
      <p class="kendis-answer-name">${escape(item.title || "")}</p>
      <ol class="fb-admin-pairs">
        ${item.pairs.map((p) => `<li><span>${fbLabel(p.left)}</span><span aria-hidden="true">til</span><span>${fbLabel(p.right)}</span></li>`).join("")}
      </ol>
      ${body}
      <button class="text-button" data-action="forbind-start" data-id="${fb.index}">Start brættet forfra</button>
    </div>`;
}

async function startForbind(index) {
  const item = braetter[index];
  if (!item) return;
  const fb = game.forbind;
  if (fb && fb.index === index) {
    if (!confirm("Start brættet forfra? Svarene bliver slettet, og pointene fra det bliver trukket fra igen.")) return;
    const undo = { [`links/${fb.key}`]: null, [`drafts/${fb.key}`]: null, [`history/forbind/${index}`]: null, ...undoGift(fb) };
    const perTeam = {};
    for (const [id, r] of Object.entries(fb.results || {})) {
      const team = teamIdOf(id, game.teams, game.teamOf, game.players);
      if (team && r.points && !fb.practice) perTeam[team] = (perTeam[team] || 0) + r.points;
    }
    for (const [team, points] of Object.entries(perTeam)) undo[`scores/${team}`] = increment(-points);
    await update(ref(db, `games/${code}`), undo);
  }
  // New ids every time, and each column shuffled on its own.
  const pairs = item.pairs.map((p) => ({ left: { ...p.left, id: randomId() }, right: { ...p.right, id: randomId() } }));
  const answer = Object.fromEntries(pairs.map((p) => [p.left.id, p.right.id]));
  // What is on each picture ("Madrid: Edificio Metrópolis"). It gives the answer away, so it waits
  // in the secret with the answer until the reveal.
  const captions = Object.fromEntries(pairs.filter((p) => p.left.caption).map((p) => [p.left.id, p.left.caption]));
  const clean = ({ id, text, image }) => ({ id, text: text || "", image: image || "" });
  const key = `${index}-${Date.now().toString(36)}`;
  await set(ref(db, `secrets/${code}/forbind`), { key, answer, captions });
  await set(ref(db, `games/${code}/forbind`), {
    key,
    index,
    ...numbering(braetter, index),
    title: item.title || "",
    left: shuffle(pairs.map((p) => clean(p.left))),
    right: shuffle(pairs.map((p) => clean(p.right))),
    status: "open",
    gift: takeGift(braetter, index, fb),
  });
}

// ---------- Pakkeleg ----------
// The admin picks a gift for the next round (or the one being played). The big screen announces
// it and hands it to the round's winner. See gifts.js.

function giftControls(type) {
  if (!game.state) return "";
  const round = game[type];
  const running = round && round.status !== "revealed";
  const current = running ? round.gift || "" : nextGift;
  const locked = running && (round.practice || round.giftDone);
  const holders = GIFTS.map((g) => {
    const who = game.gifts?.[g.id]?.holder;
    return `<li>${giftArt(g)} <span>${capitalize(giftLabel(g))} (${g.points} point): <strong>${who ? nameOf(who) : "ingen endnu"}</strong></span></li>`;
  }).join("");
  const note = running
    ? round.practice
      ? "Der spilles ikke om gaver i en prøverunde."
      : round.gift
        ? `Der spilles om ${giftLabel(giftById(round.gift))} i denne runde.`
        : "Du kan stadig lægge en gave i runden, der er i gang."
    : nextGift
      ? `Næste runde spilles om ${giftLabel(giftById(nextGift))}. Storskærmen afslører det, når runden starter.`
      : "Vælg en gave, før du starter næste runde, hvis der skal spilles om den.";
  return `
    <div class="kendis-admin gift-admin">
      <h3>Pakkeleg</h3>
      <div class="gift-pick" role="group" aria-label="${running ? "Gave i denne runde" : "Gave i næste runde"}">
        ${["", ...GIFTS.map((g) => g.id)]
          .map((id) => {
            const g = giftById(id);
            return `<button class="toggle ${current === id ? "on" : ""}" data-action="gift-pick" data-path="${type}" data-id="${id}"
              aria-pressed="${current === id}" ${locked ? "disabled" : ""}>${g ? `${giftArt(g)} ${capitalize(g.name)}` : "Ingen"}</button>`;
          })
          .join("")}
      </div>
      <p class="small">${note}</p>
      <ul class="gift-holders">${holders}</ul>
    </div>`;
}

// The gift for a round that starts now: the one picked for it, or the same as before when a round
// is started again. Practice rounds never have one.
function takeGift(list, index, before) {
  const gift = list[index]?.practice ? null : nextGift || (before?.index === index ? before.gift : null) || null;
  nextGift = "";
  return gift;
}

// Starting a round again gives its gift back to the one who had it before, if nobody has taken it since.
function undoGift(round) {
  const gift = giftById(round?.gift);
  if (!gift || !round.giftDone || !round.giftWinner || game.gifts?.[gift.id]?.key !== round.key) return {};
  return { [`gifts/${gift.id}`]: round.giftFrom ? { holder: round.giftFrom, key: "undo", at: serverNow() - 1000 } : null };
}

// ---------- The Big Christmas Race ----------

const raceQuestions = (item) => (item?.questions || []).filter((q) => q?.q && q?.answer != null && q.answer !== "");

function raceControls() {
  if (!game.state) return "";
  if (races === null) return '<div class="kendis-admin"><p class="small">Henter løbene …</p></div>';
  if (!races.length) {
    return `<div class="kendis-admin"><p class="small">Der er ingen løb endnu. De ligger i databasen under
      content/race.</p></div>`;
  }
  const r = game.race;
  if (!r) {
    return `
      <div class="kendis-admin">
        <p class="phase-detail">${roundLabel({ ...numbering(races, 0), index: 0 }, "Løb")}: <strong>${escape(races[0].title || "")}</strong>,
          ${raceQuestions(races[0]).length} spørgsmål</p>
        <button class="primary big" data-action="race-start" data-id="0">Start ${roundName(races, 0, "løb")}</button>
        <p class="small">Spørgsmålene kommer på telefonerne. Løbet slutter, når alle undtagen den sidste er i mål.</p>
      </div>`;
  }

  const item = races[r.index] || { questions: [] };
  const questions = raceQuestions(item);
  const nextIndex = r.index + 1;
  const racers = game.racers?.[r.key] || {};
  const over = r.status === "revealed";
  const people = joinedPlayers();
  const order = over
    ? Object.entries(r.results || {}).map(([id, x]) => ({ id, ...x })).sort((a, b) => a.place - b.place)
    : racePlaces(racers, people.map((c) => c.id));
  const now = serverNow();
  const rows = order
    .map((p) => {
      const me = racers[p.id] || {};
      const note = over
        ? `nr. ${p.place}, ${p.step} af ${r.count}, ${formatPoints(p.points)} point`
        : me.doneAt
          ? `i mål som nr. ${p.place}`
          : `${p.step} af ${r.count}${(me.lockedUntil || 0) > now ? ", låst" : me.wrong ? `, ${me.wrong} forkert` : ""}`;
      return `
        <li class="admin-guess ${me.doneAt || (over && p.points) ? "right" : ""}">
          <span class="admin-guess-text">${nameOf(p.id)}</span>
          <span class="admin-guess-meta">${note}</span>
        </li>`;
    })
    .join("");
  const body = over
    ? nextIndex < races.length
      ? `<button class="primary big" data-action="race-start" data-id="${nextIndex}">Start ${roundName(races, nextIndex, "løb")}</button>
         <p class="small">Næste er ${escape(races[nextIndex].title || "")}.</p>`
      : '<p class="small">Det var det sidste løb. Tryk Næste for at gå videre.</p>'
    : `<button class="text-button danger" data-action="race-stop" ${r.stopped ? "disabled" : ""}>Stop løbet nu</button>
       <p class="small">Løbet slutter af sig selv, når kun én mangler. Stop det kun, hvis det går i stå.</p>`;
  return `
    <div class="kendis-admin">
      <p class="small">${roundLabel(r, "Løb")}${r.practice ? ". Pointene tæller ikke" : ""}${over ? ". Slut" : ""}</p>
      <p class="kendis-answer-name">${escape(item.title || r.title || "")}</p>
      <div class="admin-guesses"><ul>${rows}</ul></div>
      ${body}
      <details class="race-answers">
        <summary>Spørgsmål og svar</summary>
        <ol>${questions.map((q) => `<li><span>${escape(q.q)}</span> <strong>${escape(String(q.answer))}</strong></li>`).join("")}</ol>
      </details>
      <button class="text-button" data-action="race-start" data-id="${r.index}">Start løbet forfra</button>
    </div>`;
}

async function startRace(index) {
  const item = races[index];
  const questions = raceQuestions(item);
  if (!questions.length) return;
  const r = game.race;
  if (r && r.index === index) {
    if (!confirm("Start løbet forfra? Alle starter forfra, og pointene fra det bliver trukket fra igen.")) return;
    const undo = { [`raceTries/${r.key}`]: null, [`racers/${r.key}`]: null, [`history/race/${index}`]: null, ...undoGift(r) };
    const perTeam = {};
    for (const [id, x] of Object.entries(r.results || {})) {
      const team = teamIdOf(id, game.teams, game.teamOf, game.players);
      if (team && x.points && !r.practice) perTeam[team] = (perTeam[team] || 0) + x.points;
    }
    for (const [team, points] of Object.entries(perTeam)) undo[`scores/${team}`] = increment(-points);
    await update(ref(db, `games/${code}`), undo);
  }
  // The answers and the three options wait in the secret; the phones only get the questions.
  // Everyone sees the options in the same order.
  const key = `${index}-${Date.now().toString(36)}`;
  await set(ref(db, `secrets/${code}/race`), {
    key,
    answers: questions.map((q) => ({
      answer: String(q.answer),
      aliases: (q.aliases || []).map(String),
      options: shuffle([String(q.answer), ...(q.wrong || []).map(String)].slice(0, 3)),
    })),
  });
  await set(ref(db, `games/${code}/race`), {
    key,
    index,
    ...numbering(races, index),
    title: item.title || "",
    status: "open",
    count: questions.length,
    questions: questions.map((q) => String(q.q)),
    images: questions.map((q) => q.image || ""), // a picture on the phone, if the question has one
    gift: takeGift(races, index, r),
  });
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
              <span class="points" aria-label="${formatPoints(points)} point">${formatPoints(points)}</span>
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
  return `<span class="swatch" style="--team:${t.color}" aria-hidden="true"></span>${escape(t.name)}`;
}

// A dropdown to move a player to another team. Full teams can't be picked.
function moveSelect(id, current, created) {
  const opts = created
    .map((t) => {
      const full = t.members.length >= t.max && t.id !== current;
      return `<option value="${t.id}" ${t.id === current ? "selected" : ""} ${full ? "disabled" : ""}>
        ${escape(t.name)}${full ? " (fuldt)" : ""}</option>`;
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
    <p class="field-note"><span class="swatch" id="new-color" aria-hidden="true"></span>
      <span id="new-color-text">Holdet får den farve på storskærmen.</span></p>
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
  form.addEventListener("submit", async (e) => {
    e.preventDefault();
    const name = form.elements.name.value.trim();
    if (!name) return form.elements.name.focus();
    const id = nextFreeTeamId(game.teams);
    if (!id) return toast("Der kan højst være seks hold.");
    try {
      await set(ref(db, `games/${code}/teams/${id}`), { name, icon: "", max: newTeamMax });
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
  if (!full) form.querySelector("#new-color").style.setProperty("--team", teamColor(nextFreeTeamId(game.teams)));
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
    await act(action, { id, path, n: btn.dataset.n, delta: Number(btn.dataset.delta), step: btn.dataset.step });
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

async function act(action, { id, path, n, delta, step }) {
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
      // No teams with players: everyone plays for themselves. Every character gets a team of their own
      // with a fixed id, also those who are not here yet, so someone who joins late or picks their
      // character again keeps their points. Their phone puts them on it (see join.js).
      const solo = !teams().some((t) => t.members.length);
      if (solo) {
        const changes = {};
        TEAM_IDS.forEach((id) => (changes[`teams/${id}`] = null));
        Object.keys(game.teamOf || {}).forEach((id) => (changes[`teamOf/${id}`] = null));
        CHARACTERS.forEach((c) => (changes[`teams/${soloTeamId(c.id)}`] = { name: c.name, icon: "", max: 1 }));
        joinedPlayers().forEach((c) => (changes[`teamOf/${c.id}`] = soloTeamId(c.id)));
        await update(ref(db, `games/${code}`), changes);
      }
      return set(stateRef, { ...LOBBY_STATE, phase: "playing", ...(solo ? { solo: true } : {}) });
    }
    case "next":
    case "back":
    case "goto": {
      const target =
        action === "next"
          ? Math.min(s.step + 1, DREJEBOG.length - 1)
          : action === "back"
            ? Math.max(s.step - 1, 0)
            : Math.max(0, Math.min(Number(step) || 0, DREJEBOG.length - 1));
      if (!okToLeave(target)) return;
      return update(stateRef, { step: target, reveal: false, showScores: false, showRules: false, review: null });
    }
    case "pause": {
      // A running "Hvor i verden?" clock stops too, and keeps the seconds that were left.
      const st = game.sted;
      const changes = { "state/paused": !s.paused };
      if (DREJEBOG[s.step]?.type === "sted" && st?.status === "open") {
        if (!s.paused && st.endsAt) {
          changes["sted/endsAt"] = null;
          changes["sted/remaining"] = Math.max(0, st.endsAt - serverNow());
        } else if (s.paused && !st.endsAt) {
          changes["sted/endsAt"] = serverNow() + (st.remaining || 0);
          changes["sted/remaining"] = null;
        }
      }
      return update(ref(db, `games/${code}`), changes);
    }
    case "reveal":
      return update(stateRef, { reveal: !s.reveal });
    case "scores":
      return update(stateRef, { showScores: !s.showScores, showRules: false });
    case "rules":
      return update(stateRef, { showRules: !s.showRules, showScores: false });
    case "lobby":
      if (!s.solo) {
        if (!confirm("Gå tilbage til lobbyen? Holdene og pointene bliver ikke slettet.")) return;
        return set(stateRef, LOBBY_STATE);
      }
      // Alle mod alle: the one-person teams go, the points stay (they come back with the same ids).
      if (!confirm("Gå tilbage til lobbyen? Pointene bliver ikke slettet.")) return;
      return update(ref(db, `games/${code}`), { state: LOBBY_STATE, teams: null, teamOf: null });
    case "new-game":
      if (!confirm("Start et nyt spil med de samme spillere? Holdene og pointene nulstilles.")) return;
      await remove(ref(db, `secrets/${code}`));
      return update(ref(db, `games/${code}`), {
        state: LOBBY_STATE,
        teams: null,
        teamOf: null,
        scores: null,
        kendis: null,
        guesses: null,
        verdicts: null,
        sted: null,
        pins: null,
        forbind: null,
        links: null,
        race: null,
        raceTries: null,
        racers: null,
        gifts: null,
      });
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
      // The live list picks another game by itself (a screen that showed this one makes a new game).
      await remove(ref(db, `games/${id}`));
      await remove(ref(db, `secrets/${id}`)).catch(() => {});
      return;
    }
    case "review": {
      const shown = s.review?.type === path && s.review.index === Number(id);
      return update(stateRef, { review: shown ? null : { type: path, index: Number(id) }, showScores: false, showRules: false });
    }
    case "forbind-start":
      if (!okToSkip("forbind", Number(id))) return;
      if (s.review) await update(stateRef, { review: null });
      return startForbind(Number(id));
    case "forbind-force":
      if (!confirm("Ikke alle har trykket Tjek. Vis svaret alligevel? De snore, de har nået at trække, tæller med.")) return;
      return update(ref(db, `games/${code}/forbind`), { status: "countdown", countdown: FB_COUNTDOWN });
    case "gift-pick": {
      // While a round is being played the gift goes straight on it; otherwise it waits for the next one.
      const round = game[path];
      const pick = giftById(id)?.id || "";
      if (round && round.status !== "revealed") {
        if (round.practice || round.giftDone) return;
        if (pick && !round.gift && !confirm(`Spil om ${giftLabel(giftById(pick))} i runden, der er i gang?`)) return;
        return update(ref(db, `games/${code}/${path}`), { gift: pick || null });
      }
      nextGift = nextGift === pick ? "" : pick;
      return renderControls();
    }
    case "race-start":
      if (!okToSkip("race", Number(id))) return;
      if (s.review) await update(stateRef, { review: null });
      return startRace(Number(id));
    case "race-stop":
      if (!confirm("Stop løbet nu? De, der ikke er i mål, får plads efter, hvor langt de er nået.")) return;
      return update(ref(db, `games/${code}/race`), { stopped: true });
    case "sted-start":
      if (!okToSkip("sted", Number(id))) return;
      if (s.review) await update(stateRef, { review: null });
      return startSted(Number(id));
    case "sted-stop":
      if (!confirm("Stop tiden nu? Nålene låses, og svaret vises.")) return;
      return update(ref(db, `games/${code}/sted`), { endsAt: serverNow() - 2000, remaining: null });
    case "kendis-start":
      if (!okToSkip("kendis", Number(id))) return;
      if (s.review) await update(stateRef, { review: null });
      return startKendis(Number(id));
    case "kendis-clue": {
      const k = game.kendis;
      const clues = kendisser[k.index]?.clues || [];
      if (k.clue >= clues.length) return;
      return update(ref(db, `games/${code}/kendis`), { clue: k.clue + 1, clues: clues.slice(0, k.clue + 1) });
    }
    case "kendis-countdown":
      return update(ref(db, `games/${code}/kendis`), { status: "countdown", countdown: COUNTDOWN });
    case "kendis-force":
      if (!confirm("Ikke alle hold har gættet færdig. Vis svaret alligevel? Brug det kun, hvis spillet sidder fast.")) return;
    // falls through
    case "kendis-reveal": {
      // When the answer comes, every clue is shown too.
      const item = kendisser[game.kendis.index];
      const clues = item.clues || [];
      return update(ref(db, `games/${code}/kendis`), {
        status: "revealed",
        countdown: 0,
        clues,
        clue: Math.max(1, clues.length),
        reveal: { name: item.name, image: item.image || "" },
      });
    }
    case "kendis-approve": {
      // A guess the spell check missed (a nickname, say): count it as right.
      const k = game.kendis;
      const guess = game.guesses?.[k.key]?.[id]?.[n];
      if (!guess) return;
      const points = pointsFor(guess.clue);
      if (!confirm(`Godkend "${guess.text}" som rigtigt? ${formatPoints(points)} point${k.practice ? ", men det er en prøverunde" : ""}.`)) return;
      return update(ref(db, `games/${code}`), {
        [`verdicts/${k.key}/${id}/${n}`]: { ok: true, points, as: kendisser[k.index].name, manual: true },
        ...(k.practice ? {} : { [`scores/${id}`]: increment(points) }),
      });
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
