// Made-up game data for the admin preview. No real answers.
const s = new URLSearchParams(location.search).get("s") || "lobby";
const now = Date.now();
const players = { niklas: { at: 1 }, kasper: { at: 1 }, joni: { at: 1 }, teis: { at: 1 } };
const solo = s === "solo";
const teams = solo ? {} : { t1: { name: "Nisserne", icon: "", max: 2 }, t2: { name: "Rensdyrene", icon: "", max: 3 } };
const teamOf = solo ? { teis: "t9" } : { kasper: "t1", niklas: "t2" };
const step = { solo: 0, lobby: 0, title: 1, rules: 2, kendis: 3, standings: 4, sted: 7, forbind: 11, review: 11, race: 15 }[s] ?? 0;
const game = {
  meta: { host: "x", createdAt: now - 60000 }, screen: true, players, teams, teamOf,
  presence: { niklas: true, kasper: true },
  scores: { t1: 7, t2: 4.5 },
  state: { phase: s === "lobby" || solo ? "lobby" : "playing", step, paused: s === "title", reveal: false, showScores: false },
  music: { path: "musik/julejazz.mp3" },
};
if (s !== "lobby" && !solo) game.teamOf.joni = "t2";
if (s === "kendis") {
  game.kendis = { key: "0-x", index: 0, total: 2, clue: 2, clueCount: 4, clues: ["Første ledetråd om typen", "Anden ledetråd, lidt lettere"], status: "open" };
  game.guesses = { "0-x": { t1: { 0: { text: "Forkert Navn", by: "kasper", clue: 1, at: 1 }, 1: { text: "Test Typesen", by: "kasper", clue: 2, at: 2 } }, t2: { 0: { text: "Måske ham", by: "niklas", clue: 2, at: 3 } } } };
  game.verdicts = { "0-x": { t1: { 0: { ok: false, points: 0 }, 1: { ok: true, points: 1 } } } };
}
if (s === "sted") {
  game.sted = { key: "0-y", index: 0, total: 2, image: "img/characters/lasse.jpg", status: "open", endsAt: now + 18000 };
  game.pins = { "0-y": { kasper: { lat: 50, lng: 2 }, niklas: { lat: 40, lng: 10 } } };
}
if (s === "forbind") {
  game.forbind = { key: "0-z", index: 0, total: 1, title: "Test-brættet", status: "open", left: [], right: [] };
  game.links = { "0-z": { kasper: { pairs: { l0: "r0" }, at: 1 } } };
}
if (s === "race") {
  game.race = { key: "0-r", index: 0, total: 1, number: 1, title: "Test-løbet", status: "open", count: 3, questions: ["Spørgsmål et", "Spørgsmål to", "Spørgsmål tre"] };
  game.racers = { "0-r": { kasper: { step: 3, wrong: 0, lastAt: 1, doneAt: 1 }, niklas: { step: 1, wrong: 2, lockedUntil: now + 6000 } } };
}
// "review": the second board is done, and the first is being shown again on the big screen.
if (s === "review") {
  const done = (key, index, title) => ({ key, index, total: 3, number: index + 1, title, status: "revealed", left: [], right: [], results: { kasper: { correct: 2, total: 3, points: 1 } } });
  game.forbind = done("1-z", 1, "Andet bræt");
  game.history = { forbind: { 0: done("0-z", 0, "Test-brættet"), 1: done("1-z", 1, "Andet bræt") } };
  game.state.review = { type: "forbind", index: 0 };
}
export const data = {
  admins: { vaert: true },
  ".info": { serverTimeOffset: 0 },
  games: { 2898: game, 4411: { meta: { host: "y", createdAt: now - 86400000 }, players: { teis: { at: 1 } } } },
  content: {
    kendisser: [
      { name: "Test Typesen", aliases: ["Testen"], image: "img/characters/teis.jpg", clues: ["Første ledetråd om typen", "Anden ledetråd, lidt lettere", "Tredje ledetråd", "Fjerde og nemmeste"] },
      { name: "Anden Type", image: "", clues: ["a", "b", "c", "d"] },
    ],
    steder: [{ name: "Et sted, Et land", note: "En note til værten", lat: 51, lng: 1, image: "img/characters/lasse.jpg" }, { name: "Andet sted", lat: 0, lng: 0, image: "" }],
    forbind: [
      { title: "Test-brættet", pairs: [{ left: { text: "Rød" }, right: { text: "Jordbær" } }, { left: { text: "Gul" }, right: { text: "Banan" } }, { left: { text: "Grøn" }, right: { text: "Agurk" } }] },
      { title: "Andet bræt", pairs: [{ left: { text: "A" }, right: { text: "1" } }, { left: { text: "B" }, right: { text: "2" } }, { left: { text: "C" }, right: { text: "3" } }] },
      { title: "Tredje bræt", pairs: [{ left: { text: "X" }, right: { text: "9" } }, { left: { text: "Y" }, right: { text: "8" } }, { left: { text: "Z" }, right: { text: "7" } }] },
    ],
    race: [
      { title: "Test-løbet", questions: [{ q: "Spørgsmål et", answer: "Et", wrong: ["A", "B"] }, { q: "Spørgsmål to", answer: "To", wrong: ["C", "D"] }, { q: "Spørgsmål tre", answer: "Tre", wrong: ["E", "F"] }] },
      { title: "Andet løb", questions: [{ q: "Q", answer: "A", wrong: ["B", "C"] }] },
    ],
  },
};
