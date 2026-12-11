// Pakkeleg: three gifts go round during the night, one of each colour. Now and then the admin puts
// one of them at stake in a round. Whoever wins that round takes the gift, also from someone who
// has it already; one player can hold several. At the finale each gift gives its holder extra points.
//
//   games/<code>/<type>/gift        "red" | "blue" | "yellow"   the gift at stake in this round (set by the admin)
//   games/<code>/<type>/giftDone    true once the big screen has handed it out
//   games/<code>/<type>/giftWinner  the character who took it (none if nobody won the round)
//   games/<code>/<type>/giftFrom    the character it was taken from, if someone had it
//   games/<code>/gifts/<id>         { holder, key, at }          who has each gift now
//
// Practice rounds never have a gift.
import { teamIdOf } from "./teams.js?v=2";

export const GIFTS = [
  { id: "red", name: "rød", the: "røde", points: 8, color: "#d3263a" },
  { id: "blue", name: "blå", the: "blå", points: 5, color: "#2f6fd6" },
  { id: "yellow", name: "gul", the: "gule", points: 3, color: "#f2c14e" },
];
export const giftById = (id) => GIFTS.find((g) => g.id === id) || null;
export const giftLabel = (gift) => `den ${gift.the} gave`; // "den røde gave", "den blå gave", "den gule gave"

// Who takes the gift in a revealed round, or null when nobody won it.
//   kendis:  the earliest right guess
//   sted:    the pin closest to the place
//   forbind: the most right strings (at least one), then the earliest Tjek
//   race:    the winner of the race
export function giftWinner(type, round, game) {
  if (!round?.key) return null;
  if (type === "kendis") {
    let best = null;
    for (const [team, list] of Object.entries(game.guesses?.[round.key] || {})) {
      for (const [n, g] of Object.entries(list || {})) {
        if (!game.verdicts?.[round.key]?.[team]?.[n]?.ok || !g?.by) continue;
        if (!best || (g.at || Infinity) < (best.at || Infinity)) best = g;
      }
    }
    return best?.by || null;
  }
  if (type === "sted") {
    const list = Object.entries(round.results || {}).sort(([, a], [, b]) => a.km - b.km || a.rank - b.rank);
    return list[0]?.[0] || null;
  }
  if (type === "forbind") {
    const at = (id) => game.links?.[round.key]?.[id]?.at ?? game.drafts?.[round.key]?.[id]?.at ?? Infinity;
    const list = Object.entries(round.results || {})
      .filter(([, r]) => r.correct > 0)
      .sort(([a, ra], [b, rb]) => rb.correct - ra.correct || at(a) - at(b));
    return list[0]?.[0] || null;
  }
  if (type === "race") {
    const first = Object.entries(round.results || {}).find(([, r]) => r.place === 1 && r.step > 0);
    return first?.[0] || null;
  }
  return null;
}

// The gifts each team has now, and the extra points they give at the finale: { t1: { points, gifts } }.
export function giftBonus(game) {
  const out = {};
  for (const gift of GIFTS) {
    const holder = game.gifts?.[gift.id]?.holder;
    const team = holder && teamIdOf(holder, game.teams, game.teamOf, game.players);
    if (!team) continue;
    out[team] ||= { points: 0, gifts: [] };
    out[team].points += gift.points;
    out[team].gifts.push(gift);
  }
  return out;
}

// The gifts a character holds now.
export const giftsOf = (id, game) => GIFTS.filter((g) => id && game.gifts?.[g.id]?.holder === id);

// A wrapped present in paper, drawn in CSS (see .gift in screen.css and phone.css).
export const giftArt = (gift, extra = "") => `<span class="gift ${extra}" style="--gift:${gift.color}" aria-hidden="true"></span>`;
