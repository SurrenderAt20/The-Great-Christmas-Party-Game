// The rules board for each chapter. The big screen shows it as its own step right after the
// chapter title, and the admin can bring it back at any time with "Vis reglerne".
// The numbers come from the game code itself, so the board always matches how points are given.
// Every board ends with the same line about the practice round (see runde.js), except the race,
// which has none.
import { DREJEBOG } from "./drejebog.js?v=2";
import { GUESSES, pointsFor } from "./kendis.js?v=2";
import { SECONDS, LIMITS } from "./sted.js?v=2";
import { POINTS_PER_STRING } from "./forbind.js?v=2";
import { TYPED_TRIES, PENALTY_SECONDS, PLACE_POINTS } from "./race.js?v=2";

const km = (n) => `${n.toLocaleString("da-DK")} km`;

const PRACTICE_NOTE = "Først en prøverunde. Den viser pointene, men de tæller ikke.";

export const RULES = {
  kendis: {
    title: "Kender du typen",
    steps: [
      "Storskærmen viser et sløret billede af en person.",
      `Skriv dit gæt på telefonen. Du har ${GUESSES} gæt.`,
      "Ledetrådene kommer én ad gangen. Jo før du gætter rigtigt, jo flere point.",
      "Alle, der gætter rigtigt, får point. Svaret kommer, når alle har gættet rigtigt eller brugt deres gæt.",
    ],
    pointsTitle: "Rigtigt svar",
    points: [
      ["Uden ledetråd", pointsFor(0)],
      ["Efter 1 ledetråd", pointsFor(1)],
      ["Efter 2 ledetråde", pointsFor(2)],
      ["Derefter", pointsFor(3)],
    ],
  },
  sted: {
    title: "Hvor i verden?",
    steps: [
      "Storskærmen viser et billede af et sted i verden.",
      `Du har ${SECONDS} sekunder til at sætte en nål på kortet på din telefon. Tryk Tjek, når den sidder rigtigt.`,
      "Den tætteste nål vinder. Den næste får ét point mindre, og så videre.",
      "Afstanden sætter loftet: du skal være tæt på for at få de store point.",
    ],
    pointsTitle: "Højeste point",
    points: [
      ...LIMITS.map(([limit, most]) => [`Under ${km(limit)}`, most]),
      ["Længere væk", 1],
    ],
  },
  forbind: {
    title: "Hvad hører sammen?",
    steps: [
      "Hver kasse til venstre hører sammen med én kasse til højre.",
      "Træk en snor mellem dem på din telefon.",
      "Tryk Tjek, når alle er forbundet. Så kan du ikke rette mere.",
      "Svaret vises, når alle har trykket Tjek.",
    ],
    pointsTitle: "Point",
    points: [
      ["Hver rigtig snor", POINTS_PER_STRING],
      ["Forkert snor", 0],
    ],
  },
  race: {
    title: "The Big Christmas Race",
    steps: [
      "Alle får de samme spørgsmål på telefonen, ét ad gangen.",
      "Svar rigtigt, og du klatrer ét trin op ad din snor på storskærmen.",
      `De første ${TYPED_TRIES} forsøg skriver du selv svaret. Derefter får du 3 svarmuligheder.`,
      `Et forkert svar giver ${PENALTY_SECONDS} sekunders straf.`,
      "Først i mål vinder. Løbet slutter, når kun én mangler.",
    ],
    pointsTitle: "Point",
    points: PLACE_POINTS.map((p, i) => [`${i + 1}. plads`, p]),
    noPractice: true,
  },
};

// The rules for the chapter a step belongs to, with the chapter's name, or null.
export function rulesForStep(index) {
  const step = DREJEBOG[index];
  if (!step?.chapter) return null;
  const game = DREJEBOG.find((s) => s.chapter === step.chapter && RULES[s.type]);
  if (!game) return null;
  const rules = RULES[game.type];
  return { chapter: step.chapter, ...rules, practice: rules.noPractice ? "" : PRACTICE_NOTE };
}
