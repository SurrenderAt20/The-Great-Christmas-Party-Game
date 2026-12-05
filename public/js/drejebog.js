// The run of show: one entry per screen, in order. The admin's "Næste" walks through it.
// This is a placeholder until the real rounds (quiz, video, pictures) are ready.
// Real questions and answers will live in Firebase, not here, so nobody can read them on GitHub.
export const DREJEBOG = [
  {
    type: "title",
    title: "Velkommen",
    text: "The Great Christmas Party Game begynder nu.",
  },
  {
    type: "question",
    title: "Prøverunde",
    text: "Hvor mange karakterer kan man vælge imellem?",
    answer: "Seks",
  },
  {
    type: "title",
    title: "Runde 1",
    text: "Her kommer den første rigtige runde.",
  },
  {
    type: "title",
    title: "Tak for i aften",
    text: "Vinderen kåres om lidt.",
  },
];

// The state every page reads. A game without a state node is still in the lobby.
export const LOBBY_STATE = { phase: "lobby", step: 0, paused: false, reveal: false, showScores: false };
