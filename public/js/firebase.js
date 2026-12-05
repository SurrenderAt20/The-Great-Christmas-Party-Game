// Firebase setup shared by every page.
// The web config is not a secret: access is controlled by database.rules.json.
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  signInAnonymously,
  connectAuthEmulator,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import {
  getDatabase,
  connectDatabaseEmulator,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyBluoshR6iFLXOZJE9s5IbrghP25d7nVVM",
  authDomain: "the-great-christmas-party-game.firebaseapp.com",
  databaseURL: "https://the-great-christmas-party-game-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "the-great-christmas-party-game",
  storageBucket: "the-great-christmas-party-game.firebasestorage.app",
  messagingSenderId: "276822010931",
  appId: "1:276822010931:web:65d65e9e7e3ff3767ec746",
};

export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);

// On localhost we talk to the Firebase emulators, so testing never touches the real game.
// Add ?live to the address to use the real database from localhost anyway.
const isLocal = ["localhost", "127.0.0.1"].includes(location.hostname);
if (isLocal && !new URLSearchParams(location.search).has("live")) {
  connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
  connectDatabaseEmulator(db, "127.0.0.1", 9000);
}

// Every phone and the big screen get an anonymous Firebase user.
// It is remembered by the browser, so reloading the page keeps your character.
export async function signIn() {
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  const cred = await signInAnonymously(auth);
  return cred.user;
}

export function describeError(err) {
  const code = err?.code || "";
  if (code === "auth/admin-restricted-operation" || code === "auth/operation-not-allowed") {
    return "Anonymt login er ikke slået til i Firebase. Slå det til under Authentication → Sign-in method → Anonymous.";
  }
  if (code.includes("network")) {
    return "Ingen forbindelse til internettet. Tjek wifi eller mobildata, og genindlæs siden.";
  }
  if (code === "PERMISSION_DENIED" || /permission/i.test(err?.message || "")) {
    return "Databasen afviste adgang. Databasereglerne er ikke lagt op endnu.";
  }
  return `Noget gik galt (${code || err?.message || "ukendt fejl"}). Genindlæs siden.`;
}
