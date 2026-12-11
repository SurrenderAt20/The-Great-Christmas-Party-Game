// "Hvor i verden?": a photo of a place, 30 seconds to put a pin on the map. Every player has
// their own pin. Points go to the player's team; see rankPins for how many.
//
//   content/steder                      = [{ name, lat, lng, image, note, sameWithin }]  admin only
//   secrets/<code>/sted                 = { key, name, note, lat, lng, sameWithin }  admin and the big screen only
//
// sameWithin (km, optional): every pin closer than this shares first place and its points. Used for
// small local places, where being on the spot is what counts.
//   games/<code>/sted                   = { key, index, total, image, status, endsAt, remaining, reveal, results }
//   games/<code>/pins/<key>/<character> = { lat, lng, done }                   written by that player until time is up
//                                                                              or until Tjek (done: true) locks it

export const SECONDS = 30;
// Pins that arrive this long after the deadline still count (slow phones, slow wifi).
export const GRACE_MS = 1500;

// The most a pin can earn, by its distance: 3 point under 50 km, 2 under 300 km, else 1.
export const LIMITS = [
  [50, 3],
  [300, 2],
];
export const maxPointsFor = (km) => LIMITS.find(([limit]) => km < limit)?.[1] ?? 1;

// Distance in km along the earth's surface.
export function km(a, b) {
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)));
}

// Closest first. The closest pin gets what its distance is worth (3, 2 or 1). Every next place
// gets one point less than the place before it, and never more than its own distance is worth.
// So 250 km and 275 km give 2 and 1; 30 km, 40 km and 900 km give 3, 2 and 1.
// Equal distances share a place and its points, and so do all pins within answer.sameWithin km.
export function rankPins(pins, answer) {
  const within = Number(answer?.sameWithin) || 0;
  const list = Object.entries(pins || {})
    .filter(([, p]) => Number.isFinite(p?.lat) && Number.isFinite(p?.lng))
    .map(([id, p]) => {
      const distance = Math.round(km(p, answer) * 10) / 10;
      return { id, km: distance, order: distance < within ? 0 : distance };
    })
    .sort((a, b) => a.order - b.order);
  list.forEach((entry, i) => {
    const prev = list[i - 1];
    if (prev && entry.order === prev.order) {
      entry.rank = prev.rank;
      entry.points = prev.points;
      return;
    }
    entry.rank = i + 1;
    entry.points = Math.max(0, Math.min(maxPointsFor(entry.km), prev ? prev.points - 1 : 3));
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
