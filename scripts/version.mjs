// Writes public/version.json with a new id on every deploy. Open pages check it and reload
// when it changes, so no big screen, phone or admin keeps running old code (see js/version.js).
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const file = fileURLToPath(new URL("../public/version.json", import.meta.url));
const version = new Date().toISOString();
writeFileSync(file, JSON.stringify({ version }) + "\n");
console.log(`version.json: ${version}`);
