// "Hvor i verden?": a photo of a place, 30 seconds to put a pin on the map. Every player has
// their own pin; the closest get 3, 2 and 1 point, the rest 0. Points go to the player's team.
//
//   content/steder                      = [{ name, lat, lng, image }]          admin only
//   secrets/<code>/sted                 = { key, name, lat, lng }              admin and the big screen only
//   games/<code>/sted                   = { key, index, total, image, status, endsAt, remaining, reveal, results }
//   games/<code>/pins/<key>/<character> = { lat, lng }                         written by that player until time is up

export const SECONDS = 30;
// Pins that arrive this long after the deadline still count (slow phones, slow wifi).
export const GRACE_MS = 1500;

const POINTS = [3, 2, 1];
export const pointsForRank = (rank) => POINTS[rank - 1] ?? 0;

// Distance in km along the earth's surface.
export function km(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Closest first. Equal distances share a place (and its points).
export function rankPins(pins, answer) {
  const list = Object.entries(pins || {})
    .filter(([, p]) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
    .map(([id, p]) => ({ id, km: Math.round(km(p, answer) * 10) / 10 }))
    .sort((a, b) => a.km - b.km);
  list.forEach((entry, i) => {
    entry.rank = i > 0 && entry.km === list[i - 1].km ? list[i - 1].rank : i + 1;
    entry.points = pointsForRank(entry.rank);
  });
  return list;
}

export function formatKm(value) {
  if (value < 1) return "under 1 km";
  return `${Math.round(value).toLocaleString("da-DK")} km`;
}

// Seconds left, given the server's clock. Paused rounds keep their remaining time.
export function secondsLeft(sted, serverNow) {
  if (!sted || sted.status !== "open") return 0;
  const ms = sted.endsAt ? sted.endsAt - serverNow : sted.remaining || 0;
  return Math.max(0, Math.ceil(ms / 1000));
}
