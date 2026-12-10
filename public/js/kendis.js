// "Kender du typen": a blurred picture of a famous person and clues that come one at a time.
// Every team has three guesses. The big screen checks each guess against the answer, so the
// answer never reaches the phones before it is shown.
//
//   content/kendisser              = [{ name, aliases, image, clues }]   admin only (the questions)
//   secrets/<code>                 = { name, aliases, image }            admin and the big screen only
//   games/<code>/kendis            = { key, index, total, clue, clueCount, clues, status, countdown, reveal }
//   games/<code>/guesses/<key>/<team>/<n>  = { text, by, clue, at }      written by a player on that team
//   games/<code>/verdicts/<key>/<team>/<n> = { ok, points, as }          written by the big screen

export const GUESSES = 3;
export const COUNTDOWN = 5;

// Points for a right answer, by the number of clues shown when the player guessed. A round starts
// with no clue at all (only the blurred picture): 3 point then, 2 after one clue, 1 after two,
// and half a point after three or more.
export const pointsFor = (clues) => (clues <= 0 ? 3 : clues === 1 ? 2 : clues === 2 ? 1 : 0.5);

// "uden ledetråd", "ledetråd 2": when a guess was made.
export const clueLabel = (clues) => (clues > 0 ? `ledetråd ${clues}` : "uden ledetråd");

// "Kim Larsen", "kim larsen" and "Kim-Larsen" are the same answer.
export function normalize(text) {
  return String(text)
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^a-z0-9]/g, "");
}

// How many single-letter edits turn a into b. Swapping two neighbouring letters counts as one.
export function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      }
    }
  }
  return d[a.length][b.length];
}

// True if the guess is the name or one of its aliases, with at most one letter wrong.
// Very short answers (three letters or fewer) must be spelled exactly.
// When the answer is a single name ("Ludvig"), a guess with a surname added ("Ludvig Hansen") counts too.
export function isRight(guess, secret) {
  const g = normalize(guess);
  if (!g) return false;
  const close = (text, answer) => {
    const a = normalize(answer);
    return a && distance(text, a) <= (a.length >= 4 ? 1 : 0);
  };
  if ([secret.name, ...(secret.aliases || [])].some((answer) => close(g, answer))) return true;
  const singleName = !/\s/.test(String(secret.name).trim());
  return singleName && String(guess).split(/\s+/).some((word) => close(normalize(word), secret.name));
}

// Where a team stands on the current kendis.
export function progress(teamId, kendis, guesses = {}, verdicts = {}) {
  const key = kendis?.key;
  const mine = (key && guesses[key]?.[teamId]) || {};
  const judged = (key && verdicts[key]?.[teamId]) || {};
  const list = Object.keys(mine)
    .sort()
    .map((n) => ({ n, ...mine[n], verdict: judged[n] || null }));
  const right = list.find((g) => g.verdict?.ok) || null;
  const used = list.length;
  const pending = list.some((g) => !g.verdict);
  return {
    list,
    right,
    used,
    left: right ? 0 : Math.max(0, GUESSES - used),
    pending,
    done: Boolean(right) || (used >= GUESSES && !pending),
  };
}
