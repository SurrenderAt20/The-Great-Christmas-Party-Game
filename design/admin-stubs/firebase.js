// Fake sign-in for design/admin-preview.html: always the test admin, unless ?s=login.
const s = new URLSearchParams(location.search).get("s");
const user = s === "login" ? null : { uid: "vaert", email: "vaert@eksempel.dk" };
export const adminFirebase = () => ({ auth: { currentUser: user, authStateReady: async () => {} }, db: {} });
export const finishAdminRedirect = async () => {};
export const signInAdmin = async () => {};
export const signOutAdmin = async () => {};
export const describeError = (e) => String(e?.message || e);
