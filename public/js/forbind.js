// "Hvad hører sammen?": two columns of boxes (a picture or a word). On the phone every player draws
// a string from each box on the left to the one it belongs with on the right, then presses Tjek.
// When everyone is done the big screen counts down, draws the right strings and gives the points.
//
//   content/forbind                     = [{ title, pairs: [{ left: {text, image, caption}, right: {text, image} }] }]   admin only
//                                         caption: what is on a picture, shown on the big screen at the reveal
//   secrets/<code>/forbind              = { key, answer: { leftId: rightId }, captions: { leftId: text } }   admin and the big screen only
//   games/<code>/forbind                = { key, index, total, title, left, right, status, countdown, results, reveal }
//   games/<code>/links/<key>/<character> = { pairs: { leftId: rightId }, at }       written once by that player
//
// The boxes get new random ids every time a board starts and both columns are shuffled on their
// own, so nothing the phones can see gives the answer away.

export const COUNTDOWN = 5;

// Half a point for every right string.
export const POINTS_PER_STRING = 0.5;
export function score(pairs = {}, answer = {}) {
  const total = Object.keys(answer).length;
  const correct = Object.entries(answer).filter(([left, right]) => pairs[left] === right).length;
  return { correct, total, points: correct * POINTS_PER_STRING };
}

// Points can be halves now: 3.5 is written "3,5".
export const formatPoints = (n) => Number(n || 0).toLocaleString("da-DK", { maximumFractionDigits: 1 });

// String colours, one per box on the left.
export const COLORS = ["#e8b547", "#ff9aa8", "#7fc8f8", "#7ad3a0", "#f39c5a", "#c9a7f5", "#fbf7ee", "#f7e07a"];

export function randomId() {
  return Math.random().toString(36).slice(2, 8);
}

export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

const escape = (s) =>
  String(s).replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]);

// The board: left column, room for the strings, right column. `tag` is "button" on the phone.
// A picture with no text that is not a drawing (.svg, like the flags) is a photo: it fills the box.
export const isPhoto = (item) => Boolean(item.image && !item.text && !/\.svg$/i.test(item.image));

// A board whose left column is all photos. The big screen shows those as a large gallery instead
// of a board: the strings are only drawn on the phones, and the answer comes as a label on each photo.
export const isPhotoBoard = (fb) => Boolean(fb.left?.length) && fb.left.every(isPhoto);

// The gallery: the photos in the same order as on the phones, numbered so they can be found there.
export function galleryHtml(fb) {
  return `
    <div class="fb-gallery" style="--n:${fb.left.length}">
      ${fb.left
        .map(
          (item, i) => `
        <figure class="fb-shot paper" data-id="${escape(item.id)}">
          <img src="${escape(item.image)}" alt="">
          <span class="fb-no" aria-hidden="true">${i + 1}</span>
          <figcaption hidden></figcaption>
        </figure>`,
        )
        .join("")}
    </div>`;
}

export function boardHtml(fb, tag = "div") {
  const box = (side, item, i) => `
    <li>
      <${tag} class="fb-box${item.image ? " has-image" : ""}${item.text ? " has-text" : ""}${isPhoto(item) ? " photo" : ""}" data-side="${side}"
        data-id="${escape(item.id)}" ${tag === "button" ? 'type="button"' : ""} style="--c:${side === "left" ? COLORS[i % COLORS.length] : "var(--frost)"}">
        ${item.image ? `<img src="${escape(item.image)}" alt="${escape(item.text || "")}" draggable="false">` : ""}
        ${item.text ? `<span class="fb-text">${escape(item.text)}</span>` : ""}
      </${tag}>
    </li>`;
  return `
    <div class="fb-board" style="--rows:${Math.max(fb.left?.length || 0, fb.right?.length || 0)}">
      <ol class="fb-col fb-left">${(fb.left || []).map((item, i) => box("left", item, i)).join("")}</ol>
      <ol class="fb-col fb-right">${(fb.right || []).map((item, i) => box("right", item, i)).join("")}</ol>
      <svg class="fb-strings" aria-hidden="true"></svg>
    </div>`;
}

// Where a string is tied on: the right edge of a left box, the left edge of a right box.
function knob(board, side, id, origin) {
  const el = board.querySelector(`.fb-box[data-side="${side}"][data-id="${CSS.escape(id)}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  return { x: (side === "left" ? r.right : r.left) - origin.left, y: r.top + r.height / 2 - origin.top };
}

// A string hangs a little, so it reads as a string and not a ruler line.
function path(a, b) {
  const dx = (b.x - a.x) * 0.45;
  const sag = Math.min(24, Math.abs(b.x - a.x) * 0.12);
  return `M${a.x},${a.y} C${a.x + dx},${a.y + sag} ${b.x - dx},${b.y + sag} ${b.x},${b.y}`;
}

// Draw strings: [{ left, right, color, cls }]. A draft string goes from a box to the finger: { side, id, x, y }.
export function drawStrings(board, strings, draft = null) {
  const svg = board?.querySelector(".fb-strings");
  if (!svg) return;
  const origin = svg.getBoundingClientRect();
  const leftIds = [...board.querySelectorAll('.fb-box[data-side="left"]')].map((el) => el.dataset.id);
  const parts = [];
  for (const s of strings) {
    const a = knob(board, "left", s.left, origin);
    const b = knob(board, "right", s.right, origin);
    if (!a || !b) continue;
    const color = s.color || COLORS[leftIds.indexOf(s.left) % COLORS.length];
    parts.push(`<path class="fb-string ${s.cls || ""}" d="${path(a, b)}" style="--c:${color}"${/\bdraw\b/.test(s.cls || "") ? ' pathLength="1"' : ""}/>`);
  }
  if (draft) {
    const a = knob(board, draft.side, draft.id, origin);
    if (a) {
      const b = { x: draft.x - origin.left, y: draft.y - origin.top };
      const color = draft.side === "left" ? COLORS[leftIds.indexOf(draft.id) % COLORS.length] : "#fbf7ee";
      parts.push(`<path class="fb-string draft" d="${draft.side === "left" ? path(a, b) : path(b, a)}" style="--c:${color}"/>`);
    }
  }
  svg.innerHTML = parts.join("");
}
