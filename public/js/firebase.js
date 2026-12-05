// Firebase setup shared by every page.
// The web config is not a secret: access is controlled by database.rules.json.
import { initializeApp } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-app.js";
import {
  getAuth,
  signInAnonymously,
  GoogleAuthProvider,
  signInWithPopup,
  signInWithRedirect,
  getRedirectResult,
  signOut,
} from "https://www.gstatic.com/firebasejs/11.0.2/firebase-auth.js";
import { getDatabase } from "https://www.gstatic.com/firebasejs/11.0.2/firebase-database.js";

const firebaseConfig = {
  apiKey: "AIzaSyBluoshR6iFLXOZJE9s5IbrghP25d7nVVM",
  authDomain: "the-great-christmas-party-game.firebaseapp.com",
  databaseURL: "https://the-great-christmas-party-game-default-rtdb.europe-west1.firebasedatabase.app",
  projectId: "the-great-christmas-party-game",
  storageBucket: "the-great-christmas-party-game.firebasestorage.app",
  messagingSenderId: "276822010931",
  appId: "1:276822010931:web:65d65e9e7e3ff3767ec746",
};

// Players and the big screen: an anonymous Firebase user, remembered by the browser,
// so reloading the page keeps your character.
export const app = initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const db = getDatabase(app);

export async function signIn() {
  await auth.authStateReady();
  if (auth.currentUser) return auth.currentUser;
  const cred = await signInAnonymously(auth);
  return cred.user;
}

// The admin page runs its own Firebase app, so its Google login is kept apart from the
// anonymous player login. The game host can then play and control the game on one phone.
let admin;
export function adminFirebase() {
  if (!admin) {
    const adminApp = initializeApp(firebaseConfig, "admin");
    admin = { auth: getAuth(adminApp), db: getDatabase(adminApp) };
  }
  return admin;
}

export async function signInAdmin() {
  const { auth: adminAuth } = adminFirebase();
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: "select_account" });
  try {
    return (await signInWithPopup(adminAuth, provider)).user;
  } catch (err) {
    // Some phone browsers block popups: fall back to a full-page redirect.
    if (err?.code === "auth/popup-blocked") return signInWithRedirect(adminAuth, provider);
    throw err;
  }
}

export async function finishAdminRedirect() {
  const { auth: adminAuth } = adminFirebase();
  try {
    await getRedirectResult(adminAuth);
  } catch {
    /* no redirect in progress */
  }
}

export function signOutAdmin() {
  return signOut(adminFirebase().auth);
}

export function describeError(err) {
  const code = err?.code || "";
  if (code === "auth/admin-restricted-operation" || code === "auth/operation-not-allowed") {
    return "Login-metoden er ikke slået til i Firebase. Slå den til under Authentication → Sign-in method.";
  }
  if (code === "auth/popup-closed-by-user" || code === "auth/cancelled-popup-request") {
    return "Login blev afbrudt. Prøv igen.";
  }
  if (code === "auth/unauthorized-domain") {
    return "Denne adresse må ikke bruges til login. Tilføj den under Authentication → Settings → Authorized domains.";
  }
  if (code.includes("network")) {
    return "Ingen forbindelse til internettet. Tjek wifi eller mobildata, og genindlæs siden.";
  }
  if (code === "PERMISSION_DENIED" || /permission/i.test(err?.message || "")) {
    return "Databasen afviste adgang.";
  }
  return `Noget gik galt (${code || err?.message || "ukendt fejl"}). Genindlæs siden.`;
}
