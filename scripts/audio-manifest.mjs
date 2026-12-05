// Lists every sound in public/audio/<group>/ in public/audio/manifest.json.
// Runs automatically before each `firebase deploy` (see firebase.json), so new files just work.
import { readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../public/audio/", import.meta.url));
const audio = /\.(mp3|m4a|wav|ogg)$/i;
const manifest = {};

for (const group of readdirSync(root).sort()) {
  const dir = join(root, group);
  if (!statSync(dir).isDirectory()) continue;
  const files = readdirSync(dir)
    .filter((f) => audio.test(f))
    .sort((a, b) => a.localeCompare(b, "da"));
  if (files.length) manifest[group] = files;
}

writeFileSync(join(root, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
const count = Object.values(manifest).reduce((n, f) => n + f.length, 0);
console.log(`audio/manifest.json: ${count} sounds in ${Object.keys(manifest).length} groups`);
