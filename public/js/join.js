// Phone page: enter the game code, pick one of the six characters, then join a team.
import { db, signIn, describeError } from "./firebase.js?v=2";
import { CHARACTERS, imageFor } from "./characters.js?v=2";
import { DREJEBOG, LOBBY_STATE } from "./drejebog.js?v=2";
import { teamList, playingTeams, soloTeamId, namesList, nameOf } from "./teams.js?v=2";
import { GUESSES, pointsFor, clueLabel, progress } from "./kendis.js?v=2";
import { roundLabel, NOT_COUNTED } from "./runde.js?v=2";
import { formatKm, secondsLeft } from "./sted.js?v=2";
import { createMap, pinElement, drawLines } from "./map.js?v=2";
import { boardHtml, drawStrings, formatPoints } from "./forbind.js?v=2";
import { TYPED_TRIES, PENALTY_SECONDS, racerNow, racePlaces } from "./race.js?v=2";
import { giftById, giftLabel, giftsOf, giftBonus, giftArt } from "./gifts.js?v=2";
import {
  ref,
  get,
  onValue,
  onDisconnect,
  set,
  remove,
  serverTimestamp,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";
import { watchVersion } from "./version.js?v=2";

watchVersion();

const app = document.getElementById("app");
const toastEl = document.getElementById("toast");
const giftBanner = document.getElementById("gift-banner");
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
    <header class="page-head brand-head">
      <svg class="brand-heart" aria-hidden="true"><use href="#hjerte"/></svg>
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
  const s = gameState();
  joinSoloTeam(me, s);
  renderGiftBanner(me, s);
  const step = DREJEBOG[s.step] || DREJEBOG[0];
  if (me && s.phase === "playing" && step.type === "kendis" && game.kendis) return renderKendis(me, step);
  if (me && s.phase === "playing" && step.type === "sted" && game.sted) return renderSted(me, step);
  if (me && s.phase === "playing" && step.type === "forbind" && game.forbind) return renderForbind(me, step);
  if (me && s.phase === "playing" && step.type === "race" && game.race) return renderRace(me, step);
  closePlaceMap();
  app.dataset.key = "";
  if (me) renderChosen(me);
  else renderPicker();
}

// Alle mod alle: someone who joins after the start (or picks their character again) has no team yet.
// The admin made one for every character, so the phone puts its player on their own.
let soloJoining = null;
function joinSoloTeam(me, s) {
  if (!me || s.phase !== "playing" || !s.solo || game.teamOf?.[me.id] || soloJoining === me.id) return;
  const team = soloTeamId(me.id);
  if (!team || !game.teams?.[team]) return;
  soloJoining = me.id;
  set(ref(db, `games/${code}/teamOf/${me.id}`), team)
    .catch(() => {})
    .finally(() => (soloJoining = null));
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
          ? "Alle fem karakterer er taget, så spillet er fuldt."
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
                <span class="swatch" aria-hidden="true"></span>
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
  const points = formatPoints((team && game.scores?.[team.id]) || 0);
  const mates = team ? team.members.filter((id) => id !== me.id) : [];
  // Alle mod alle is the normal game, so only a real team gets a line.
  const teamLine = mates.length
    ? `<p class="team-line" style="--team:${team.color}">${escape(team.name)} med ${namesList(mates)}</p>`
    : "";
  const we = mates.length ? "I" : "Du";
  return `
    <h1>${s.paused ? "Pause" : `${points} point`}</h1>
    ${teamLine}
    <p class="lede">${
      s.paused
        ? `Spillet er sat på pause. ${we} har ${points} point.`
        : s.showRules || DREJEBOG[s.step]?.type === "rules"
          ? "Reglerne står på storskærmen."
          : s.showScores || DREJEBOG[s.step]?.type === "standings"
            ? "Stillingen står på storskærmen."
          : DREJEBOG[s.step]?.type === "finale"
            ? finaleLine(team)
            : "Spillet er i gang. Kig på storskærmen."
    }</p>`;
}

// Your place at the end of the night, with equal points sharing a place. The gifts count here.
function finaleLine(team) {
  if (!team) return "Vinderne står på storskærmen.";
  const bonus = giftBonus(game);
  const total = (t) => (game.scores?.[t.id] || 0) + (bonus[t.id]?.points || 0);
  const mine = total(team);
  const better = playingTeams(game.teams, game.teamOf, players()).filter((t) => total(t) > mine).length;
  const gifts = bonus[team.id] ? ` Gaverne gav ${formatPoints(bonus[team.id].points)} ekstra point.` : "";
  return `${team.members.length > 1 ? "I" : "Du"} blev nr. ${better + 1}.${gifts} Vinderne står på storskærmen.`;
}

// ---------- Pakkeleg ----------
// A strip at the top: the gift at stake in the round being played, or else the gifts you hold.
const GIFT_HOW = {
  kendis: "Det hurtigste rigtige gæt tager den.",
  sted: "Den, der kommer tættest på, tager den.",
  forbind: "Flest rigtige snore tager den.",
  race: "Vinderen af løbet tager den.",
};
function renderGiftBanner(me, s) {
  const type = s.phase === "playing" ? DREJEBOG[s.step]?.type : null;
  const round = GIFT_HOW[type] ? game[type] : null;
  const gift = giftById(round?.gift);
  let html = "";
  if (me && gift && !round.giftDone && !round.practice && round.status !== "revealed") {
    html = `${giftArt(gift)}<span><b>Der spilles om ${giftLabel(gift)}.</b> ${GIFT_HOW[type]}</span>`;
  } else if (me && s.phase === "playing") {
    const mine = giftsOf(me.id, game);
    if (mine.length) {
      const points = mine.reduce((sum, g) => sum + g.points, 0);
      const names = mine.map(giftLabel);
      const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} og ${names.at(-1)}` : names[0];
      html = `${mine.map((g) => giftArt(g)).join("")}<span>Du har ${list}. ${
        mine.length > 1 ? "De" : "Den"
      } giver ${points} point til sidst, hvis ingen stjæler ${mine.length > 1 ? "dem" : "den"}.</span>`;
    }
  }
  giftBanner.hidden = !html;
  if (giftBanner.dataset.html !== html) {
    giftBanner.dataset.html = html;
    giftBanner.innerHTML = html;
  }
}

// ---------- Kender du typen ----------
// The page is built once per kendis and then only updated in place, so the guess field keeps
// what you are typing (and the keyboard stays open) when something else in the game changes.

function renderKendis(me, step) {
  const k = game.kendis;
  const s = gameState();
  const team = playingTeams(game.teams, game.teamOf, players()).find((t) => t.members.includes(me.id));
  const viewKey = `${k.key}/${me.id}`;

  if (app.dataset.key !== viewKey) {
    app.dataset.key = viewKey;
    app.className = "join kendis-phone";
    app.innerHTML = `
      <header class="page-head">
        <p class="game-name" id="k-where"></p>
        <h1>${escape(step.title)}</h1>
      </header>
      ${
        team && team.members.length > 1 // alone, the "team" is just your own name
          ? `<p class="team-line" style="--team:${team.color}">${escape(team.name)}</p>`
          : ""
      }
      <ol class="phone-clues" id="k-clues" aria-label="Ledetrådene"></ol>
      <div class="k-status" id="k-status" aria-live="polite"></div>
      <form class="guess-form" id="k-form" autocomplete="off">
        <p class="kendis-hint" id="k-hint" hidden></p>
        <label class="field">
          <span class="field-label" id="k-left"></span>
          <input name="guess" maxlength="60" autocomplete="off" autocorrect="off" autocapitalize="words"
            spellcheck="false" enterkeyhint="send" placeholder="Hvem er det?">
        </label>
        <button class="primary" type="submit">Gæt</button>
      </form>
      <ul class="guess-list" id="k-guesses" aria-label="Jeres gæt"></ul>`;
    app.querySelector("#k-form").addEventListener("submit", (e) => {
      e.preventDefault();
      submitGuess(me, e.target.elements.guess);
    });
  }

  const p = team ? progress(team.id, k, game.guesses, game.verdicts) : null;
  const we = team && team.members.length > 1 ? "I" : "Du";
  const our = we === "I" ? "jeres" : "dine";

  app.querySelector("#k-where").textContent = `Spil ${code}, ${roundLabel(k, "type").toLowerCase()}`;
  const hintEl = app.querySelector("#k-hint");
  hintEl.hidden = !k.hint;
  hintEl.textContent = k.hint || "";

  const clues = k.clues || [];
  const cluesEl = app.querySelector("#k-clues");
  if (cluesEl.dataset.count !== String(clues.length)) {
    cluesEl.dataset.count = String(clues.length);
    cluesEl.innerHTML = clues.length
      ? clues
      .map(
        (text, i) => `
        <li class="phone-clue${i === clues.length - 1 ? " latest" : ""}">
          <span class="clue-no" aria-label="Ledetråd ${i + 1}">${i + 1}</span>
          <p>${escape(text)}</p>
        </li>`,
      )
      .join("")
      : `<li class="phone-clue no-clue"><p>Ingen ledetråde endnu. Gæt ud fra billedet på storskærmen${
          k.practice ? ". Det er en prøverunde, så den tæller ikke." : " og få 3 point."
        }</p></li>`;
  }

  // What happens now.
  app.classList.toggle("revealed", k.status === "revealed");
  const statusEl = app.querySelector("#k-status");
  const form = app.querySelector("#k-form");
  const open = k.status === "open" && !s.paused;
  let status = "";
  if (k.status === "revealed") {
    const won = p?.right ? formatPoints(p.right.verdict.points) : "";
    const got = !p?.right
      ? `${we} gættede ikke rigtigt denne gang.`
      : k.practice
        ? `${we} gættede rigtigt. Det ville give ${won} point, ${NOT_COUNTED}.`
        : `${we} gættede rigtigt og fik ${won} point.`;
    status = `
      ${k.reveal?.image ? `<img class="k-reveal-img" src="${escape(k.reveal.image)}" alt="">` : ""}
      <p class="k-big">Det var ${escape(k.reveal?.name || "")}</p>
      <p class="lede">${got}</p>`;
  } else if (p?.right) {
    status = `
      <p class="k-big right">Rigtigt!</p>
      <p class="lede">Det er ${escape(p.right.verdict.as || p.right.text)}. ${
        k.practice
          ? `Det ville give ${formatPoints(p.right.verdict.points)} point, ${NOT_COUNTED}.`
          : `${we} får ${formatPoints(p.right.verdict.points)} point.`
      }</p>`;
  } else if (k.status === "countdown") {
    status = `<p class="k-big">Svaret kommer om ${k.countdown}</p>`;
  } else if (s.paused) {
    status = '<p class="k-big">Pause</p>';
  } else if (p && p.left === 0 && !p.pending) {
    status = `<p class="lede">${we} har brugt ${our} ${GUESSES} gæt. Svaret kommer, når alle har gættet.</p>`;
  }
  if (statusEl.innerHTML !== status) statusEl.innerHTML = status;

  const canGuess = Boolean(p) && open && !p.right && p.left > 0;
  form.hidden = !canGuess;
  const button = form.querySelector("button");
  button.disabled = p?.pending || false;
  button.textContent = p?.pending ? "Tjekker gættet …" : "Gæt";
  if (p) {
    app.querySelector("#k-left").textContent =
      `${p.left} gæt tilbage. Rigtigt nu ${k.practice ? "ville give" : "giver"} ${formatPoints(pointsFor(k.clue))} point${
        k.practice ? ", men prøverunden tæller ikke" : ""
      }.`;
  }

  // Your team's guesses so far.
  const list = p?.list || [];
  app.querySelector("#k-guesses").innerHTML = list
    .map((g) => {
      const verdict = g.verdict ? (g.verdict.ok ? "Rigtigt" : "Forkert") : "Tjekker";
      const cls = g.verdict ? (g.verdict.ok ? "right" : "wrong") : "pending";
      return `
        <li class="guess ${cls}">
          <span class="guess-text">${escape(g.text)}</span>
          <span class="guess-meta">${nameOf(g.by)}, ${clueLabel(g.clue)}</span>
          <span class="guess-verdict">${verdict}</span>
        </li>`;
    })
    .join("");
}

async function submitGuess(me, input) {
  const text = input.value.trim().replace(/\s+/g, " ");
  if (!text) return input.focus();
  const k = game.kendis;
  const team = playingTeams(game.teams, game.teamOf, players()).find((t) => t.members.includes(me.id));
  if (!k || !team || busy) return;
  const p = progress(team.id, k, game.guesses, game.verdicts);
  if (p.left <= 0 || p.right || p.pending) return;
  busy = true;
  try {
    // The rules only accept guess number n if it is still free, so two teammates can't both use it.
    await set(ref(db, `games/${code}/guesses/${k.key}/${team.id}/${p.used}`), {
      text: text.slice(0, 60),
      by: me.id,
      clue: k.clue,
      at: serverTimestamp(),
    });
    input.value = "";
  } catch {
    const now = game.kendis;
    if (now?.key !== k.key || now.status !== "open") toast("For sent. Der kan ikke gættes længere.");
    else if (gameState().paused) toast("Spillet er sat på pause.");
    else if (game.guesses?.[k.key]?.[team.id]?.[p.used]) toast("En på dit hold gættede samtidig. Se jeres gæt herunder.");
    else toast("Gættet kom ikke igennem. Prøv igen.");
  } finally {
    busy = false;
  }
}

// ---------- Hvor i verden? ----------
// Tap the map to put your pin, drag it to move it, and press Tjek to lock it. Pins also lock when
// the time is up; a pin without Tjek still counts. When everyone has pressed Tjek the answer comes.
// Like the kendis page, this is built once per place and then updated in place, so the map stays put.

let serverOffset = 0;
onValue(ref(db, ".info/serverTimeOffset"), (snap) => (serverOffset = snap.val() || 0));
const serverNow = () => Date.now() + serverOffset;

let placeMap = null; // { key, map, maplibregl, marker, revealed }

function closePlaceMap() {
  placeMap?.map?.remove();
  placeMap = null;
}

function renderSted(me, step) {
  const st = game.sted;
  const viewKey = `sted:${st.key}/${me.id}`;
  if (app.dataset.key !== viewKey) {
    closePlaceMap();
    app.dataset.key = viewKey;
    app.className = "join sted-phone";
    app.innerHTML = `
      <header class="page-head">
        <p class="game-name" id="s-where"></p>
        <h1>${escape(step.title)}</h1>
      </header>
      <div class="sted-phone-top">
        <p class="s-timer" id="s-timer"></p>
        <button class="sted-thumb" id="s-thumb" type="button" aria-label="Vis billedet større"><img alt=""></button>
      </div>
      <div class="k-status" id="s-status" aria-live="polite"></div>
      <div class="phone-map" id="s-map" aria-label="Verdenskort. Tryk for at sætte din nål."></div>
      <button class="primary big" id="s-check" type="button"></button>`;
    app.querySelector("#s-thumb").addEventListener("click", () => app.classList.toggle("photo-open"));
    app.querySelector("#s-check").addEventListener("click", () => confirmPin(me));
    openPlaceMap(me, st);
  }

  app.querySelector("#s-where").textContent = `Spil ${code}, ${roundLabel(st, "destination").toLowerCase()}`;
  const thumb = app.querySelector("#s-thumb img");
  if (st.image && thumb.getAttribute("src") !== st.image) thumb.src = st.image;
  app.classList.toggle("revealed", st.status === "revealed");
  tickPlace();

  const mine = game.pins?.[st.key]?.[me.id];
  let status = "";
  if (st.status === "revealed") {
    const r = st.results?.[me.id];
    status = `
      <p class="k-big">Det var ${escape(st.reveal?.name || "")}</p>
      ${st.reveal?.note ? `<p class="lede">${escape(st.reveal.note)}</p>` : ""}
      <p class="lede">${
        r
          ? `Du var ${formatKm(r.km)} væk. Plads ${r.rank}${
              st.practice
                ? `. Det ville give ${r.points} point, ${NOT_COUNTED}`
                : r.points
                  ? ` og ${r.points} point`
                  : ", ingen point"
            }.`
          : "Du nåede ikke at sætte en nål."
      }</p>`;
    showAnswerOnMap(me, st, mine);
  } else if (mine?.done) {
    const waiting = CHARACTERS.filter((c) => players()[c.id] && !game.pins?.[st.key]?.[c.id]?.done).map((c) => c.id);
    status = `<p class="lede">Din nål er låst.${waiting.length ? ` Venter på ${namesList(waiting)}.` : ""}</p>`;
  } else if (gameState().paused) {
    status = '<p class="lede">Pause. Tiden står stille.</p>';
  } else {
    status = `<p class="lede">${
      mine
        ? "Du kan stadig flytte nålen. Tryk Tjek, når den sidder rigtigt."
        : "Tryk på kortet, hvor du tror billedet er taget."
    }</p>`;
  }
  const statusEl = app.querySelector("#s-status");
  if (statusEl.innerHTML !== status) statusEl.innerHTML = status;

  placeMap?.marker?.setDraggable(canPin());
  const check = app.querySelector("#s-check");
  check.hidden = st.status !== "open" || Boolean(mine?.done);
  check.disabled = !mine || !canPin();
  check.textContent = mine ? "Tjek" : "Sæt din nål først";
}

async function openPlaceMap(me, st) {
  const key = st.key;
  placeMap = { key };
  try {
    const { map, maplibregl } = await createMap(app.querySelector("#s-map"));
    if (placeMap?.key !== key) return map.remove();
    Object.assign(placeMap, { map, maplibregl });
    const saved = game.pins?.[key]?.[me.id];
    if (saved) putMarker(me, [saved.lng, saved.lat]);
    map.on("click", (e) => {
      if (!canPin()) return;
      const at = e.lngLat.wrap();
      putMarker(me, [at.lng, at.lat]);
      savePin(me, at);
    });
    if (game.sted?.status === "revealed") showAnswerOnMap(me, game.sted, saved);
  } catch (err) {
    app.querySelector("#s-map").innerHTML = `<p class="lede">${escape(err.message)}</p>`;
  }
}

function canPin() {
  const st = game.sted;
  const me = mine();
  return (
    st?.status === "open" &&
    Boolean(st.endsAt) &&
    !gameState().paused &&
    st.endsAt > serverNow() &&
    !game.pins?.[st.key]?.[me?.id]?.done
  );
}

function putMarker(me, lngLat) {
  const { map, maplibregl } = placeMap || {};
  if (!map) return;
  if (placeMap.marker) return placeMap.marker.setLngLat(lngLat);
  const marker = new maplibregl.Marker({ element: pinElement({ image: imageFor(me.id) }), draggable: true })
    .setLngLat(lngLat)
    .addTo(map);
  marker.on("dragend", () => {
    if (!canPin()) return;
    savePin(me, marker.getLngLat().wrap());
  });
  placeMap.marker = marker;
}

async function savePin(me, at) {
  const st = game.sted;
  const round = (n) => Math.round(n * 100000) / 100000;
  try {
    await set(ref(db, `games/${code}/pins/${st.key}/${me.id}`), { lat: round(at.lat), lng: round(at.lng) });
  } catch {
    toast(canPin() ? "Nålen kom ikke igennem. Prøv igen." : "Tiden er gået. Nålen blev ikke flyttet.");
  }
}

// Tjek: the pin is sent once more, now locked, from where the marker stands.
async function confirmPin(me) {
  const st = game.sted;
  const at = placeMap?.marker?.getLngLat().wrap() || game.pins?.[st?.key]?.[me.id];
  if (!at || !canPin()) return;
  const round = (n) => Math.round(n * 100000) / 100000;
  const check = app.querySelector("#s-check");
  check.disabled = true;
  try {
    await set(ref(db, `games/${code}/pins/${st.key}/${me.id}`), { lat: round(at.lat), lng: round(at.lng), done: true });
  } catch {
    check.disabled = false;
    toast(canPin() ? "Nålen kom ikke igennem. Prøv igen." : "Tiden er gået. Din nål tæller, hvor den står.");
  }
}

function showAnswerOnMap(me, st, mine) {
  const { map, maplibregl } = placeMap || {};
  if (!map || placeMap.revealed || !st.reveal) return;
  placeMap.revealed = true;
  placeMap.marker?.setDraggable(false);
  const truth = [st.reveal.lng, st.reveal.lat];
  const draw = () => {
    // No name tag here: the name is in the text above, and a long tag would be cut off on a phone.
    new maplibregl.Marker({ element: pinElement({ answer: true }) }).setLngLat(truth).addTo(map);
    if (mine) {
      drawLines(map, "my-line", [{ from: [mine.lng, mine.lat], to: truth, color: "#b5162b" }]);
      map.fitBounds(new maplibregl.LngLatBounds(truth, truth).extend([mine.lng, mine.lat]), { padding: 60, maxZoom: 11 }); // close guesses: zoom right in
    } else {
      map.flyTo({ center: truth, zoom: 4 });
    }
  };
  if (map.loaded()) draw();
  else map.once("load", draw);
}

function tickPlace() {
  const st = game.sted;
  const timer = app.querySelector("#s-timer");
  if (!st || !timer) return;
  timer.hidden = st.status !== "open";
  if (st.status !== "open") return;
  const left = secondsLeft(st, serverNow());
  timer.textContent = !st.endsAt ? `${left} sek. (pause)` : left > 0 ? `${left} sek.` : "Tiden er gået";
  timer.classList.toggle("hurry", Boolean(st.endsAt) && left <= 5);
  timer.classList.toggle("over", Boolean(st.endsAt) && left <= 0);
}
setInterval(tickPlace, 250);

// ---------- Hvad hører sammen? ----------
// Drag a string from a box to a box in the other column, or tap one box and then the other.
// Dropping a string outside the boxes takes it off again. The strings stay on the phone (and
// survive a reload) until Tjek sends them; after that they're locked.

let fbState = null; // { key, me, links: { leftId: rightId }, selected, drag }

function fbStore(key, id) {
  return `tgcpg.links.${code}.${key}.${id}`;
}

function renderForbind(me, step) {
  const fb = game.forbind;
  const viewKey = `forbind:${fb.key}/${me.id}`;
  if (app.dataset.key !== viewKey) {
    app.dataset.key = viewKey;
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(fbStore(fb.key, me.id)) || "{}");
    } catch {
      saved = {};
    }
    fbState = { key: fb.key, me, links: saved, selected: null, drag: null };
    app.className = "join forbind-phone";
    app.innerHTML = `
      <header class="page-head">
        <p class="game-name" id="f-where"></p>
        <h1>${escape(fb.title || step.title)}</h1>
      </header>
      <div class="k-status" id="f-status" aria-live="polite"></div>
      ${boardHtml(fb, "button")}
      <button class="primary big" id="f-check" type="button"></button>
      <div class="fb-lightbox" id="f-lightbox" hidden>
        <img alt="">
        <p>Tryk for at lukke</p>
      </div>`;
    addZoomButtons();
    wireBoard();
    if (Object.keys(saved).length) sendDraft();
    app.querySelector("#f-check").addEventListener("click", () => submitLinks(me));
  }

  const sent = game.links?.[fb.key]?.[me.id];
  const s = gameState();
  const total = fb.left?.length || 0;
  app.querySelector("#f-where").textContent = `Spil ${code}, ${step.chapter ? `${step.chapter}, ` : ""}${roundLabel(fb, "bræt").toLowerCase()}`;
  app.classList.toggle("revealed", fb.status === "revealed");
  app.classList.toggle("locked", !canLink());

  let status = "";
  if (fb.status === "revealed") {
    const r = fb.results?.[me.id];
    status = r
      ? `<p class="k-big${r.correct === r.total ? " right" : ""}">${r.correct} af ${r.total} rigtige</p>
         <p class="lede">${r.unsent ? "Du nåede ikke at trykke Tjek, men dine snore tæller. " : ""}${
           fb.practice ? `Det ville give ${formatPoints(r.points)} point, ${NOT_COUNTED}.` : `Det giver ${formatPoints(r.points)} point.`
         } Grønne snore er rigtige, de gule streger er facit.</p>`
      : `<p class="k-big">Du nåede ikke at trække nogen snore</p><p class="lede">De gule streger er facit.</p>`;
  } else if (fb.status === "countdown") {
    status = `<p class="k-big">Svaret kommer om ${fb.countdown}</p>`;
  } else if (sent) {
    const waiting = CHARACTERS.filter((c) => players()[c.id] && !game.links?.[fb.key]?.[c.id]).map((c) => c.id);
    status = `<p class="lede">Dine snore er sendt.${waiting.length ? ` Venter på ${namesList(waiting)}.` : ""}</p>`;
  } else if (s.paused) {
    status = '<p class="lede">Pause. Du kan fortsætte om lidt.</p>';
  } else {
    status = '<p class="lede">Træk en snor fra hver kasse til den, der hører til. Tryk Tjek, når alle er forbundet.</p>';
  }
  const statusEl = app.querySelector("#f-status");
  if (statusEl.innerHTML !== status) statusEl.innerHTML = status;

  const check = app.querySelector("#f-check");
  const count = Object.keys(fbState.links).length;
  check.hidden = Boolean(sent) || fb.status !== "open";
  check.disabled = count < total || s.paused;
  check.textContent = count < total ? `Forbind alle først (${count} af ${total})` : "Tjek";
  drawPhoneStrings();
}

function canLink() {
  const fb = game.forbind;
  const me = fbState?.me;
  return Boolean(fb && me && fb.status === "open" && !gameState().paused && !game.links?.[fb.key]?.[me.id]);
}

function drawPhoneStrings() {
  const fb = game.forbind;
  const board = app.querySelector(".fb-board");
  if (!fb || !board || !fbState) return;
  const sent = game.links?.[fb.key]?.[fbState.me.id]?.pairs;
  const mine = sent || fbState.links;
  let strings = Object.entries(mine).map(([left, right]) => ({ left, right }));
  if (fb.status === "revealed" && fb.reveal?.pairs) {
    const answer = fb.reveal.pairs;
    strings = [
      ...Object.entries(answer)
        .filter(([left, right]) => mine[left] !== right)
        .map(([left, right]) => ({ left, right, cls: "answer" })),
      ...strings.map((s) => ({ ...s, cls: answer[s.left] === s.right ? "right" : "wrong" })),
    ];
  }
  const leftColor = Object.fromEntries(
    [...board.querySelectorAll('.fb-box[data-side="left"]')].map((el) => [el.dataset.id, el.style.getPropertyValue("--c")]),
  );
  board.querySelectorAll(".fb-box").forEach((el) => {
    const id = el.dataset.id;
    const tiedTo = el.dataset.side === "right" ? Object.keys(mine).find((left) => mine[left] === id) : null;
    const linked = el.dataset.side === "left" ? id in mine : Boolean(tiedTo);
    // The knob on the right takes the colour of the string tied to it.
    if (el.dataset.side === "right") el.style.setProperty("--c", tiedTo ? leftColor[tiedTo] : "var(--frost)");
    el.classList.toggle("linked", linked);
    el.classList.toggle("selected", fbState.selected?.id === id);
    el.disabled = !canLink();
  });
  drawStrings(board, strings, fbState.drag?.moved ? fbState.drag : null);
}

// Photos are small on a phone: a magnifier in the corner shows one in full width. It sits next to
// the box, not in it, so tapping it never starts a string, and it still works after Tjek.
const MAGNIFIER =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10" cy="10" r="6.5"/><path d="M15 15l6 6"/></svg>';

function addZoomButtons() {
  app.querySelectorAll(".fb-left .fb-box.photo").forEach((box, i) => {
    box.insertAdjacentHTML("beforeend", `<span class="fb-no" aria-hidden="true">${i + 1}</span>`);
  });
  app.querySelectorAll(".fb-box.photo").forEach((box) => {
    const button = document.createElement("button");
    button.type = "button";
    button.className = "fb-zoom";
    button.setAttribute("aria-label", "Vis billedet større");
    button.dataset.src = box.querySelector("img").getAttribute("src");
    button.innerHTML = MAGNIFIER;
    box.after(button);
  });
  const lightbox = app.querySelector("#f-lightbox");
  app.querySelector(".fb-board").addEventListener("click", (e) => {
    const zoom = e.target.closest(".fb-zoom");
    if (!zoom) return;
    lightbox.querySelector("img").src = zoom.dataset.src;
    lightbox.hidden = false;
  });
  lightbox.addEventListener("click", () => (lightbox.hidden = true));
}

function wireBoard() {
  const board = app.querySelector(".fb-board");
  board.addEventListener("pointerdown", (e) => {
    const box = e.target.closest(".fb-box");
    if (!box || !canLink()) return;
    e.preventDefault();
    board.setPointerCapture?.(e.pointerId);
    fbState.drag = { side: box.dataset.side, id: box.dataset.id, x: e.clientX, y: e.clientY, x0: e.clientX, y0: e.clientY, moved: false };
  });
  board.addEventListener("pointermove", (e) => {
    const d = fbState?.drag;
    if (!d) return;
    d.x = e.clientX;
    d.y = e.clientY;
    if (!d.moved && Math.hypot(d.x - d.x0, d.y - d.y0) < 10) return;
    d.moved = true;
    fbState.selected = null;
    drawPhoneStrings();
  });
  board.addEventListener("pointerup", (e) => {
    const d = fbState?.drag;
    if (!d) return;
    fbState.drag = null;
    const target = document.elementFromPoint(e.clientX, e.clientY)?.closest(".fb-box");
    if (!d.moved) tapBox(d);
    else if (target && target.dataset.side !== d.side) linkBoxes(d, target.dataset);
    else if (!target) unlinkBox(d);
    renderForbind(fbState.me, DREJEBOG[gameState().step]);
  });
  board.addEventListener("pointercancel", () => {
    if (fbState) fbState.drag = null;
    drawPhoneStrings();
  });
  // Redraw when the pictures have loaded or the phone turns, so the strings stay on the boxes.
  board.addEventListener("load", drawPhoneStrings, true);
}
addEventListener("resize", () => drawPhoneStrings());

function tapBox(box) {
  const sel = fbState.selected;
  if (sel && sel.side !== box.side) {
    linkBoxes(sel, box);
    fbState.selected = null;
  } else {
    fbState.selected = sel?.id === box.id ? null : { side: box.side, id: box.id };
  }
}

function linkBoxes(a, b) {
  const left = a.side === "left" ? a.id : b.id;
  const right = a.side === "left" ? b.id : a.id;
  // Every box has one string: tying a new one unties the old ones on both boxes.
  for (const [l, r] of Object.entries(fbState.links)) if (r === right) delete fbState.links[l];
  fbState.links[left] = right;
  saveLinks();
}

function unlinkBox(box) {
  if (box.side === "left") delete fbState.links[box.id];
  else for (const [l, r] of Object.entries(fbState.links)) if (r === box.id) delete fbState.links[l];
  saveLinks();
}

function saveLinks() {
  try {
    localStorage.setItem(fbStore(fbState.key, fbState.me.id), JSON.stringify(fbState.links));
  } catch {
    /* private mode: the strings just aren't remembered on reload */
  }
  sendDraft();
}

// The strings so far also go to the game as a draft. If the admin shows the answer before
// someone has pressed Tjek, the strings they managed to tie still count.
let draftTimer = null;
function sendDraft() {
  clearTimeout(draftTimer);
  const { key, me, links } = fbState;
  draftTimer = setTimeout(() => {
    if (!canLink()) return;
    const draft = ref(db, `games/${code}/drafts/${key}/${me.id}`);
    (Object.keys(links).length ? set(draft, { pairs: links, at: serverTimestamp() }) : remove(draft)).catch(() => {});
  }, 300);
}

async function submitLinks(me) {
  const fb = game.forbind;
  if (!fb || busy || !canLink() || Object.keys(fbState.links).length < (fb.left?.length || 0)) return;
  busy = true;
  try {
    await set(ref(db, `games/${code}/links/${fb.key}/${me.id}`), { pairs: fbState.links, at: serverTimestamp() });
  } catch {
    if (gameState().paused) toast("Spillet er sat på pause.");
    else if (game.forbind?.status !== "open") toast("For sent. Svaret er på vej.");
    else toast("Snorene kom ikke igennem. Prøv igen.");
  } finally {
    busy = false;
  }
}

// ---------- The Big Christmas Race ----------
// One question at a time. Type the answer the first two tries, then pick one of three. A wrong
// answer locks the phone for a few seconds. The page is built once per race and then updated in
// place, so the answer field keeps the keyboard open from one question to the next.

// The phone waits a little past the lock, so the database (which checks it too) has surely let go.
const LOCK_MARGIN_MS = 400;
let raceSeen = null; // { key, step }: to say "Rigtigt!" when the step goes up
let raceRightUntil = 0;

function renderRace(me, step) {
  const r = game.race;
  const viewKey = `race:${r.key}/${me.id}`;
  if (app.dataset.key !== viewKey) {
    app.dataset.key = viewKey;
    app.className = "join race-phone";
    app.innerHTML = `
      <header class="page-head">
        <p class="game-name" id="r-where"></p>
        <h1>${escape(r.title || step.title)}</h1>
      </header>
      <div class="r-rope" id="r-rope" aria-hidden="true"><span></span></div>
      <div class="k-status" id="r-status" aria-live="polite"></div>
      <article class="r-question paper" id="r-question">
        <p class="r-no" id="r-no"></p>
        <p class="r-text" id="r-text"></p>
        <figure class="r-figure" id="r-figure" hidden>
          <img alt="">
          <button class="fb-zoom" type="button" aria-label="Vis billedet større">${MAGNIFIER}</button>
        </figure>
      </article>
      <form class="guess-form" id="r-form" autocomplete="off">
        <label class="field">
          <span class="field-label" id="r-left"></span>
          <input name="answer" maxlength="60" autocomplete="off" autocorrect="off" autocapitalize="sentences"
            spellcheck="false" enterkeyhint="send" placeholder="Dit svar">
        </label>
        <button class="primary" type="submit">Svar</button>
      </form>
      <div class="r-options" id="r-options" hidden>
        <p class="field-label">Vælg det rigtige svar.</p>
        <div class="r-options" id="r-option-list" role="group" aria-label="Svarmuligheder"></div>
      </div>
      <div class="fb-lightbox" id="r-lightbox" hidden>
        <img alt="">
        <p>Tryk for at lukke</p>
      </div>`;
    // The picture in full size: tap it or the magnifier, and tap again to close.
    const lightbox = app.querySelector("#r-lightbox");
    app.querySelector("#r-figure").addEventListener("click", () => {
      lightbox.querySelector("img").src = app.querySelector("#r-figure img").getAttribute("src");
      lightbox.hidden = false;
    });
    lightbox.addEventListener("click", () => (lightbox.hidden = true));
    app.querySelector("#r-form").addEventListener("submit", (e) => {
      e.preventDefault();
      sendRaceAnswer(me, e.target.elements.answer);
    });
    app.querySelector("#r-options").addEventListener("click", (e) => {
      const btn = e.target.closest("button[data-value]");
      if (btn) sendRaceAnswer(me, null, btn.dataset.value);
    });
  }
  updateRace(me);
}

function updateRace(me) {
  const r = game.race;
  if (!r || !me) return;
  const racer = game.racers?.[r.key]?.[me.id] || {};
  const now = racerNow(racer, game.raceTries?.[r.key]?.[me.id], serverNow() - LOCK_MARGIN_MS);
  const count = r.count || r.questions?.length || 0;
  const s = gameState();

  // A right answer: the step went up since last time.
  if (raceSeen?.key === r.key && now.step > raceSeen.step) raceRightUntil = Date.now() + 1600;
  raceSeen = { key: r.key, step: now.step };

  app.querySelector("#r-where").textContent = `Spil ${code}, ${roundLabel(r, "løb").toLowerCase()}`;
  app.querySelector("#r-rope span").style.width = `${count ? (now.step / count) * 100 : 0}%`;

  const over = r.status === "revealed";
  const question = app.querySelector("#r-question");
  question.hidden = over || now.done;
  app.querySelector("#r-no").textContent = `Spørgsmål ${Math.min(now.step + 1, count)} af ${count}`;
  const text = r.questions?.[now.step] || "";
  const textEl = app.querySelector("#r-text");
  if (textEl.textContent !== text) textEl.textContent = text;
  const image = r.images?.[now.step] || "";
  const figure = app.querySelector("#r-figure");
  figure.hidden = !image || over || now.done;
  if (image && figure.querySelector("img").getAttribute("src") !== image) figure.querySelector("img").src = image;
  if (!image || over || now.done) app.querySelector("#r-lightbox").hidden = true;

  let status = "";
  if (over) {
    const res = r.results?.[me.id];
    status = res
      ? `<p class="k-big${res.place === 1 ? " right" : ""}">Nr. ${res.place}</p>
         <p class="lede">${
           r.practice
             ? `Det ville give ${formatPoints(res.points)} point, ${NOT_COUNTED}.`
             : res.points
               ? `Du fik ${formatPoints(res.points)} point.`
               : "Det gav ingen point denne gang."
         } Du nåede ${res.step} af ${count} spørgsmål.</p>`
      : '<p class="lede">Løbet er slut.</p>';
  } else if (now.done) {
    const ids = Object.keys(players());
    const place = racePlaces(game.racers?.[r.key], ids).find((p) => p.id === me.id)?.place;
    status = `<p class="k-big right">Du er i mål!</p><p class="lede">Du er nr. ${place}. Løbet slutter, når kun én mangler.</p>`;
  } else if (Date.now() < raceRightUntil) {
    status = '<p class="k-big right">Rigtigt!</p>';
  } else if (s.paused) {
    status = '<p class="k-big">Pause</p>';
  } else if (now.lockedFor > 0) {
    status = `<p class="k-big">Forkert</p><p class="lede">Du kan svare igen om ${now.lockedFor} sek.</p>`;
  }
  setHtml(app.querySelector("#r-status"), status);

  const canAnswer = r.status === "open" && !s.paused && !now.done && !now.pending && now.lockedFor === 0;
  const form = app.querySelector("#r-form");
  form.hidden = over || now.done || now.pick;
  const input = form.elements.answer;
  input.disabled = !canAnswer;
  const button = form.querySelector("button");
  button.disabled = !canAnswer;
  button.textContent = now.pending ? "Tjekker …" : "Svar";
  app.querySelector("#r-left").textContent = `Forsøg ${now.wrong + 1} af ${TYPED_TRIES}. Derefter får du 3 svarmuligheder.`;

  const options = app.querySelector("#r-option-list");
  const list = over || now.done || !now.pick ? [] : racer.options || [];
  const html = list
    .map((o) => {
      const out = now.out.includes(o);
      return `<button type="button" class="r-option paper${out ? " out" : ""}" data-value="${escape(o)}"
        ${out || !canAnswer ? "disabled" : ""}>${escape(o)}</button>`;
    })
    .join("");
  setHtml(options, html);
  app.querySelector("#r-options").hidden = !list.length;
}

// Only rebuild when something changed. (The browser writes innerHTML back in its own way, so
// comparing with it would rebuild the buttons every tick, and a tap in between would be lost.)
function setHtml(el, html) {
  if (el.dataset.html === html) return;
  el.dataset.html = html;
  el.innerHTML = html;
}

async function sendRaceAnswer(me, input, picked) {
  const r = game.race;
  const text = String(picked ?? input?.value ?? "").trim().replace(/\s+/g, " ");
  if (!r || busy) return;
  if (!text) return input?.focus();
  const now = racerNow(game.racers?.[r.key]?.[me.id], game.raceTries?.[r.key]?.[me.id], serverNow() - LOCK_MARGIN_MS);
  if (r.status !== "open" || now.done || now.pending || now.lockedFor > 0) return;
  if ((picked != null) !== now.pick) return; // typed while the options came, or the other way round
  busy = true;
  try {
    // The rules only take the answer for the question you are on, and not while you are locked.
    await set(ref(db, `games/${code}/raceTries/${r.key}/${me.id}`), {
      q: now.step,
      n: now.wrong + 1,
      text: text.slice(0, 60),
      at: serverTimestamp(),
    });
    if (input) input.value = "";
  } catch {
    if (gameState().paused) toast("Spillet er sat på pause.");
    else if (game.race?.key !== r.key || game.race.status !== "open") toast("For sent. Løbet er slut.");
    else toast("Svaret kom ikke igennem. Prøv igen.");
  } finally {
    busy = false;
    if (app.dataset.key?.startsWith("race:")) updateRace(mine());
  }
}

// The lock counts down, and "Rigtigt!" goes away again.
setInterval(() => {
  if (app.dataset.key?.startsWith("race:")) updateRace(mine());
}, 250);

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
