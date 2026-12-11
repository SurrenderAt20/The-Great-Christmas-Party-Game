// "The Big Christmas Race": everyone gets the same questions on their phone, one at a time. A right
// answer moves you one step up your rope on the big screen. The first two tries on a question you
// type the answer; from the third try you pick one of three. A wrong answer locks the phone for a
// while. The race is over when everyone but the last one is at the top (or the admin stops it).
// The chapter can have more than one race; each is a round of its own, with its own questions.
//
//   content/race                         = [{ title, practice?, questions: [{ q, image?, answer, aliases?, wrong: [a, b] }] }]
//                                          admin only
//   secrets/<code>/race                  = { key, answers: [{ answer, aliases, options }] }  admin and the big screen
//   games/<code>/race                    = { key, index, number, total, title, status, count, questions, images, stopped, results }
//   games/<code>/raceTries/<key>/<char>  = { q, n, text, picked, at }   the player's latest answer, written by them
//   games/<code>/racers/<key>/<char>     = { step, wrong, lockedUntil, options, out, lastAt, doneAt }
//                                                                       written by the big screen, which judges
//
// A try is for question q (0-based) and is try number n on it (1, 2, 3 …). The big screen only
// judges a try whose q is the player's step and whose n is one more than their wrong answers so far.
// "out" are the options already picked wrong on this question, so the phone can grey them out.
import { isRight, normalize } from "./kendis.js?v=2";

export const TYPED_TRIES = 2; // tries you type yourself before the three options come
export const PENALTY_SECONDS = 10;
// Points by place at the end of the race. Places after the last listed get nothing.
export const PLACE_POINTS = [3, 2, 1, 0.5, 0];
export const pointsForPlace = (place) => PLACE_POINTS[place - 1] ?? 0;

// A typed answer counts with one letter wrong, like "Kender du typen". A number must be the same
// number: "4,2", "4.2" and "4,2 %" are all right for 4,2, but "4,8" is not. A picked option must
// be the answer itself.
const asNumber = (s) => {
  const t = String(s).replace(/[\s%]/g, "").replace(",", ".");
  return /^\d+(\.\d+)?$/.test(t) ? Number(t) : null;
};
export function raceIsRight(text, answer, picked = false) {
  if (picked) return String(text) === String(answer.answer);
  const all = [answer.answer, ...(answer.aliases || [])];
  if (asNumber(answer.answer) !== null) {
    const n = asNumber(text);
    return all.some((a) => (asNumber(a) !== null ? n !== null && asNumber(a) === n : normalize(a) === normalize(text)));
  }
  return isRight(text, { name: answer.answer, aliases: answer.aliases || [] });
}

// The places, best first: those at the top by the time they got there, then the rest by how far
// they got and how early they got that far. Everyone in `ids` gets a place.
export function racePlaces(racers = {}, ids = []) {
  const list = ids.map((id) => ({ id, ...(racers[id] || {}), step: racers[id]?.step || 0 }));
  list.sort((a, b) => {
    if (a.doneAt && b.doneAt) return a.doneAt - b.doneAt;
    if (a.doneAt || b.doneAt) return a.doneAt ? -1 : 1;
    if (a.step !== b.step) return b.step - a.step;
    return (a.lastAt || Infinity) - (b.lastAt || Infinity);
  });
  return list.map((r, i) => ({ id: r.id, place: i + 1, step: r.step, done: Boolean(r.doneAt), points: pointsForPlace(i + 1) }));
}

// Over when everyone but one is at the top. Alone, you race until you get there.
export function raceOver(racers = {}, ids = []) {
  const done = ids.filter((id) => racers[id]?.doneAt).length;
  return ids.length > 0 && done >= Math.max(1, ids.length - 1);
}

// The race a player is in right now: where they are and what they can do.
export function racerNow(racer = {}, tryNow, now) {
  const step = racer.step || 0;
  const wrong = racer.wrong || 0;
  const pending = Boolean(tryNow && !racer.doneAt && tryNow.q === step && tryNow.n === wrong + 1);
  const lockedFor = Math.max(0, Math.ceil(((racer.lockedUntil || 0) - now) / 1000));
  return { step, wrong, pending, lockedFor, done: Boolean(racer.doneAt), pick: wrong >= TYPED_TRIES, out: racer.out || [] };
}
