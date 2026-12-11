// "Seneste nyt": short headlines about what just happened, for the ticker under the scoreboard.
// The big screen writes a round's headlines when it reveals the answer, so they survive a reload:
//
//   games/<code>/news/<roundKey> = { at, lines: ["…", "…"] }     written by the big screen
//
// The standings lines are worked out live from the scores and never stored.
import { nameOf, namesList } from "./teams.js?v=2";
import { GUESSES } from "./kendis.js?v=2";
import { formatKm } from "./sted.js?v=2";
import { formatPoints } from "./forbind.js?v=2";

const ORDINAL = ["første", "anden", "tredje", "fjerde", "femte", "sjette"];
const points = (n) => `${formatPoints(n)} point`;

// Kender du typen: who got it, on which clue, and who ran out of guesses.
export function kendisNews(name, teams, guesses = {}, verdicts = {}) {
  const rights = [];
  const wrongs = [];
  const missed = [];
  for (const t of teams) {
    const mine = guesses[t.id] || {};
    const judged = verdicts[t.id] || {};
    const list = Object.keys(mine).sort().map((n) => ({ ...mine[n], verdict: judged[n] }));
    const right = list.find((g) => g.verdict?.ok);
    if (right) {
      const when = !right.clue
        ? "uden en eneste ledetråd"
        : right.clue === 1
          ? "allerede på første ledetråd"
          : `på ${ORDINAL[right.clue - 1] || right.clue + "."} ledetråd`;
      rights.push(`${t.name} genkendte ${name} ${when} og fik ${points(right.verdict.points)}`);
    } else if (list.length >= GUESSES) {
      missed.push(t.name);
      const last = list.at(-1)?.text;
      if (last) wrongs.push(`${t.name} gættede på “${last.trim()}”. Det var ${name}`);
    }
  }
  if (!rights.length) rights.push(`Ingen genkendte ${name}`);
  if (missed.length) wrongs.push(`${listOf(missed)} brugte alle ${GUESSES} gæt uden at ramme`);
  return [...rights, ...wrongs];
}

// Hvor i verden?: the closest and the furthest pin, and who never put one down.
export function stedNews(place, ranked, playerIds) {
  const lines = [];
  if (ranked.length) {
    const best = ranked.filter((r) => r.rank === 1).map((r) => r.id);
    const km = ranked[0].km;
    const from = km < 1 ? "under 1 km" : formatKm(km);
    lines.push(`${namesList(best)} satte ${best.length > 1 ? "deres nåle" : "sin nål"} ${from} fra ${place}. Tættest af alle`);
  }
  if (ranked.length > 1 && ranked.at(-1).km > ranked[0].km) {
    const worst = ranked.at(-1);
    lines.push(`${nameOf(worst.id)} ramte ${formatKm(worst.km)} ved siden af ${place}`);
  }
  const none = playerIds.filter((id) => !ranked.some((r) => r.id === id));
  if (none.length) lines.push(`${namesList(none)} nåede ikke at sætte en nål`);
  return lines;
}

// Hvad hører sammen?: the best board, and anyone who got every string right.
export function forbindNews(title, results) {
  const list = Object.entries(results).map(([id, r]) => ({ id, ...r }));
  if (!list.length) return [];
  const total = list[0].total;
  const perfect = list.filter((r) => r.correct === total).map((r) => r.id);
  if (perfect.length) return [`${namesList(perfect)} forbandt alle ${total} rigtigt i “${title}”`];
  const top = Math.max(...list.map((r) => r.correct));
  const best = list.filter((r) => r.correct === top).map((r) => r.id);
  return [`Ingen fik alle ${total} i “${title}”. ${namesList(best)} kom tættest med ${top} rigtige`];
}

// The Big Christmas Race: the winner, the rest of the podium, and anyone who did not get to the top.
export function raceNews(places, count) {
  if (!places.length) return [];
  const [first, ...rest] = places;
  const lines = [
    first.done
      ? `${nameOf(first.id)} vandt The Big Christmas Race`
      : `Ingen nåede i mål. ${nameOf(first.id)} kom længst med ${first.step} af ${count}`,
  ];
  const podium = rest.filter((r) => r.place <= 3);
  if (podium.length) lines.push(podium.map((r) => `${nameOf(r.id)} blev nr. ${r.place}`).join(", "));
  const out = places.filter((r) => !r.done);
  if (first.done && out.length) lines.push(`${namesList(out.map((r) => r.id))} nåede ikke i mål`);
  return lines;
}

// The standings right now, from a list sorted by points: [{ name, points }].
export function standingsNews(list) {
  if (list.length < 2 || list[0].points === 0) return [];
  const [a, b] = list;
  if (a.points === b.points) {
    const tied = list.filter((t) => t.points === a.points).map((t) => t.name);
    return [`${listOf(tied)} deler førstepladsen med ${points(a.points)}`];
  }
  return [`${a.name} fører med ${points(a.points)}`, `${b.name} er ${points(a.points - b.points)} fra førstepladsen`];
}

// Every stored headline, newest round first.
export function storedNews(news = {}) {
  return Object.values(news)
    .sort((x, y) => (y.at || 0) - (x.at || 0))
    .flatMap((n) => n.lines || []);
}

function listOf(names) {
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} og ${names.at(-1)}` : names[0] || "";
}
