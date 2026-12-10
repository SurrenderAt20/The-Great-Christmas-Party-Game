// Reloads the page when a new version of the game is deployed (scripts/version.mjs writes
// version.json on every deploy). Pages check every 20 seconds and when they come back into view.
const EVERY = 20_000;

// Someone typing (a guess, a team name) is never interrupted: the reload waits until they're done.
const typing = () => {
  const el = document.activeElement;
  return Boolean(el?.matches?.("input, textarea") && el.value);
};

export function watchVersion({ beforeReload } = {}) {
  let current = null;
  const check = async () => {
    try {
      const res = await fetch(`/version.json?t=${Date.now()}`, { cache: "no-store" });
      if (!res.ok) return;
      const { version } = await res.json();
      if (!version) return;
      if (current === null) current = version;
      else if (version !== current && !typing()) {
        beforeReload?.();
        location.reload();
      }
    } catch {
      // Offline for a moment: try again next time.
    }
  };
  check();
  setInterval(check, EVERY);
  document.addEventListener("visibilitychange", () => document.visibilityState === "visible" && check());
}
