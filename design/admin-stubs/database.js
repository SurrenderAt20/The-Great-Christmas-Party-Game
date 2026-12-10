// Fake Realtime Database for design/admin-preview.html. Keeps everything in memory.
import { data } from "./fixture.js";
const listeners = [];
const parts = (p) => p.split("/").filter(Boolean);
const read = (p) => parts(p).reduce((o, k) => (o == null ? undefined : o[k]), data);
function write(p, v) {
  const ks = parts(p); let o = data;
  ks.slice(0, -1).forEach((k) => (o = o[k] ??= {}));
  if (v === null) delete o[ks.at(-1)]; else o[ks.at(-1)] = v;
}
const snap = (p, key) => ({
  key, val: () => structuredClone(read(p) ?? null), exists: () => read(p) != null,
  forEach(cb) { for (const k of Object.keys(read(p) || {})) cb(snap(`${p}/${k}`, k)); },
});
const fire = () => listeners.forEach(({ p, cb }) => cb(snap(p, parts(p).at(-1))));
export const ref = (db, path = "") => ({ path });
export const query = (r) => r;
export const orderByChild = () => null;
export const limitToLast = () => null;
export const increment = (n) => ({ __inc: n });
export const get = async (r) => snap(r.path, parts(r.path).at(-1));
export function onValue(r, cb) { listeners.push({ p: r.path, cb }); queueMicrotask(() => cb(snap(r.path, parts(r.path).at(-1)))); return () => {}; }
export async function set(r, v) { write(r.path, v); fire(); }
export async function remove(r) { write(r.path, null); fire(); }
export async function update(r, changes) {
  for (const [k, v] of Object.entries(changes)) {
    const p = `${r.path}/${k}`;
    write(p, v && v.__inc !== undefined ? (read(p) || 0) + v.__inc : v);
  }
  fire();
}
export async function runTransaction(r, fn) { write(r.path, fn(read(r.path))); fire(); }
