// Sound files live in public/audio/<group>/<file>. scripts/audio-manifest.mjs lists them in
// audio/manifest.json on every deploy, so dropping in a new file is all it takes.
// A group named after a character (e.g. "kasper") holds that person's voice lines;
// "musik" holds background music; any other folder becomes its own group on the soundboard.

let manifest;
export function loadSounds() {
  manifest ??= fetch("audio/manifest.json", { cache: "no-cache" })
    .then((r) => (r.ok ? r.json() : {}))
    .catch(() => ({}));
  return manifest;
}

export const soundUrl = (path) => `audio/${path}`;

export const MUSIC_GROUP = "musik";

// Readable button label from a file name: "husk-at-skaale.mp3" -> "Husk at skåle".
// File names stay plain ASCII, so "aa" stands for "å" (the old Danish spelling).
export function labelFor(file) {
  const text = file
    .replace(/\.[a-z0-9]+$/i, "")
    .replace(/[-_]+/g, " ")
    .replace(/aa/g, "å")
    .replace(/Aa/g, "Å")
    .trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// The line a character says when they join, if there is one: any file named "klar.*".
export function joinLineFor(sounds, characterId) {
  const file = (sounds[characterId] || []).find((f) => /^klar\.[a-z0-9]+$/i.test(f));
  return file ? `${characterId}/${file}` : null;
}
