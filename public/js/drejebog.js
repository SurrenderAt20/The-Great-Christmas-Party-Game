// The run of show: one entry per screen, in order. The admin's "Næste" walks through it.
// Answers never live here (the repo is public): the kendis round reads its people from Firebase.
//
//   title   a big heading with a line of text
//   rules   the rules board of the chapter (see regler.js)
//   kendis  "Kender du typen" (see kendis.js), with every kendis from content/kendisser in order
//   sted    "Hvor i verden?" (see sted.js), one round per place in content/steder
//   forbind "Hvad hører sammen?" (see forbind.js), one round per board in content/forbind
//   race    "The Big Christmas Race" (see race.js), one race with every question in content/race
//   standings  the standings between two chapters (the same board as the admin's "Vis stillingen")
//   finale  the winners on a podium, and everyone's points on a list
export const DREJEBOG = [
  {
    type: "title",
    title: "Velkommen",
    text: "The Great Christmas Party Game begynder nu.",
  },
  {
    type: "title",
    title: "Kapitel 1",
    text: "Første runde: Kender du typen.",
    chapter: "Kapitel 1",
  },
  {
    type: "rules",
    title: "Reglerne",
    chapter: "Kapitel 1",
  },
  {
    type: "kendis",
    title: "Kender du typen",
    chapter: "Kapitel 1",
  },
  {
    type: "standings",
    title: "Stillingen efter kapitel 1",
  },
  {
    type: "title",
    title: "Kapitel 2",
    text: "Hvor i verden? Sæt en nål, hvor billedet er taget.",
    chapter: "Kapitel 2",
  },
  {
    type: "rules",
    title: "Reglerne",
    chapter: "Kapitel 2",
  },
  {
    type: "sted",
    title: "Hvor i verden?",
    chapter: "Kapitel 2",
  },
  {
    type: "standings",
    title: "Stillingen efter kapitel 2",
  },
  {
    type: "title",
    title: "Kapitel 3",
    text: "Hvad hører sammen? Træk en snor fra hver kasse til den, der hører til.",
    chapter: "Kapitel 3",
  },
  {
    type: "rules",
    title: "Reglerne",
    chapter: "Kapitel 3",
  },
  {
    type: "forbind",
    title: "Hvad hører sammen?",
    chapter: "Kapitel 3",
  },
  {
    type: "standings",
    title: "Stillingen efter kapitel 3",
  },
  {
    type: "title",
    title: "Kapitel 4",
    text: "The Big Christmas Race. Svar rigtigt, og klatr op ad din snor.",
    chapter: "Kapitel 4",
  },
  {
    type: "rules",
    title: "Reglerne",
    chapter: "Kapitel 4",
  },
  {
    type: "race",
    title: "The Big Christmas Race",
    chapter: "Kapitel 4",
  },
  {
    type: "title",
    title: "Tak for i aften",
    text: "Vinderen kåres om lidt.",
  },
  {
    type: "finale",
    title: "Vinderne",
  },
];

// The parts the admin can jump between: each chapter (its title screen and its rounds) and
// every step outside a chapter on its own.
export function sections() {
  const list = [];
  DREJEBOG.forEach((step, i) => {
    const prev = list[list.length - 1];
    if (step.chapter && prev?.chapter === step.chapter) {
      prev.end = i;
      if (step.type !== "title" && step.type !== "rules") prev.rounds.push(step.title);
      return;
    }
    list.push({ chapter: step.chapter || null, title: step.title, start: i, end: i, rounds: step.type !== "title" ? [step.title] : [] });
  });
  return list.map((s) => ({ ...s, label: s.chapter ? `${s.chapter}: ${s.rounds.join(", ") || s.title}` : s.title }));
}

// The state every page reads. A game without a state node is still in the lobby.
export const LOBBY_STATE = { phase: "lobby", step: 0, paused: false, reveal: false, showScores: false, showRules: false };
