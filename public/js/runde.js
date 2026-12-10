// Practice rounds. In content/kendisser, content/steder and content/forbind an item can be marked
// { practice: true }; it goes first in its list. It plays like any other round and shows the
// points it would have given, but nothing is added to the scores and it gets no news.
// The real rounds are numbered without it: "Prøverunde", then "Type 1 af 2", "Type 2 af 2".

export const PRACTICE = "Prøverunde";

// What the admin writes on the round when it starts.
export function numbering(list, index) {
  const practice = Boolean(list[index]?.practice);
  return {
    practice: practice || null,
    number: practice ? null : list.slice(0, index + 1).filter((x) => !x.practice).length,
    total: list.filter((x) => !x.practice).length,
  };
}

// "Prøverunde" or "Type 2 af 3". Rounds started before practice rounds existed have no number.
export const roundLabel = (round, noun) =>
  round.practice ? PRACTICE : `${noun} ${round.number ?? round.index + 1} af ${round.total}`;

// For the admin's buttons: "prøverunden" or "type 2".
export function roundName(list, index, noun) {
  if (list[index]?.practice) return "prøverunden";
  return `${noun} ${list.slice(0, index + 1).filter((x) => !x.practice).length}`;
}

// "… ville give 3 point, men det er en prøverunde."
export const NOT_COUNTED = "men det er en prøverunde, så det tæller ikke";
