const configuredBase = (import.meta.env.VITE_API_BASE_URL || "").trim().replace(/\/$/, "");
export const apiBase = import.meta.env.PROD && configuredBase.includes("localhost")
  ? ""
  : configuredBase || (import.meta.env.DEV && typeof window !== "undefined" && window.location.hostname === "localhost" && window.location.port !== "8787" ? "http://localhost:8787" : "");

const storageKey = "muse-albums-auth-session";
const listeners = new Set();
let refreshPromise;

function readSession() {
  try { return JSON.parse(localStorage.getItem(storageKey) || "null"); }
  catch { return null; }
}

function saveSession(session, event) {
  if (session) localStorage.setItem(storageKey, JSON.stringify(session));
  else localStorage.removeItem(storageKey);
  listeners.forEach((listener) => listener(event, session));
}

async function request(action, data = {}, accessToken) {
  const response = await fetch(`${apiBase}/api/auth`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(accessToken ? { Authorization: `Bearer ${accessToken}` } : {}) },
    body: JSON.stringify({ action, ...data }),
    cache: "no-store",
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error || "Authentication is unavailable.");
  return payload;
}

function normalizeSession(payload) {
  return payload.access_token ? {
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
    expires_at: payload.expires_at || Math.floor(Date.now() / 1000) + Number(payload.expires_in || 3600),
    token_type: payload.token_type || "bearer",
    user: payload.user,
  } : null;
}

async function getSession() {
  let session = readSession();
  if (!session?.refresh_token || !session?.user?.id) return { data: { session: null }, error: null };
  if (session.expires_at * 1000 <= Date.now() + 30_000) {
    refreshPromise ||= request("refresh", { refresh_token: session.refresh_token })
      .then((payload) => {
        const refreshed = normalizeSession(payload);
        saveSession(refreshed, "TOKEN_REFRESHED");
        return refreshed;
      }).finally(() => { refreshPromise = null; });
    try { session = await refreshPromise; }
    catch (error) { saveSession(null, "SIGNED_OUT"); return { data: { session: null }, error }; }
  }
  return { data: { session }, error: null };
}

if (typeof window !== "undefined") window.addEventListener("storage", (event) => {
  if (event.key === storageKey) listeners.forEach((listener) => listener(event.newValue ? "SIGNED_IN" : "SIGNED_OUT", readSession()));
});

export const serverAuthClient = { auth: {
  getSession,
  onAuthStateChange(callback) {
    listeners.add(callback);
    return { data: { subscription: { unsubscribe: () => listeners.delete(callback) } } };
  },
  async signInWithPassword({ email, password }) {
    try {
      const session = normalizeSession(await request("login", { email, password }));
      if (!session) throw new Error("Sign in did not return a session.");
      saveSession(session, "SIGNED_IN");
      return { data: { session, user: session.user }, error: null };
    } catch (error) { return { data: { session: null, user: null }, error }; }
  },
  async signUp({ email, password, options }) {
    try {
      const payload = await request("register", { email, password, full_name: options?.data?.full_name });
      const session = normalizeSession(payload);
      if (session) saveSession(session, "SIGNED_IN");
      return { data: { session, user: payload.user || null }, error: null };
    } catch (error) { return { data: { session: null, user: null }, error }; }
  },
  async signOut() {
    const session = readSession();
    try { if (session?.access_token) await request("logout", {}, session.access_token); }
    catch { /* Clear the local session even if its token has expired. */ }
    saveSession(null, "SIGNED_OUT");
    return { error: null };
  },
} };
