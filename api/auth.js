import { config, requireSupabaseConfig } from "../serverless/config.js";
import { requireUser } from "../serverless/auth.js";
import { handleOptions, readJsonBody, sendJson } from "../serverless/http.js";

async function authRequest(path, body, token = config.supabase.serviceRoleKey) {
  requireSupabaseConfig();
  const response = await fetch(`${config.supabase.url.replace(/\/$/, "")}/auth/v1/${path}`, {
    method: "POST",
    headers: {
      apikey: config.supabase.serviceRoleKey,
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(body),
    cache: "no-store",
  });
  const data = await response.json().catch(() => ({}));
  return { status: response.status, ok: response.ok, data };
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") {
      const user = await requireUser(req, res);
      if (user) sendJson(res, 200, { user });
      return;
    }
    if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
    const body = await readJsonBody(req);
    const action = String(body.action || "");
    if (action === "login" || action === "register") {
      const email = String(body.email || "").trim().toLowerCase();
      const password = String(body.password || "");
      if (!email || !password || (action === "register" && password.length < 8)) {
        return sendJson(res, 400, { error: "Enter a valid email and password (at least 8 characters for registration)." });
      }
      const path = action === "login" ? "token?grant_type=password" : "signup";
      const payload = action === "login"
        ? { email, password }
        : { email, password, data: { full_name: String(body.full_name || "").trim().slice(0, 120) } };
      const result = await authRequest(path, payload);
      return sendJson(res, result.status, result.ok ? result.data : { error: result.data.msg || result.data.error_description || result.data.message || "Authentication failed." });
    }
    if (action === "refresh") {
      if (!body.refresh_token) return sendJson(res, 400, { error: "A refresh token is required." });
      const result = await authRequest("token?grant_type=refresh_token", { refresh_token: body.refresh_token });
      return sendJson(res, result.status, result.ok ? result.data : { error: "Your session has expired. Please sign in again." });
    }
    if (action === "logout") {
      const user = await requireUser(req, res);
      if (!user) return;
      const token = String(req.headers.authorization).replace(/^Bearer\s+/i, "");
      const result = await authRequest("logout", {}, token);
      return sendJson(res, result.ok ? 200 : result.status, result.ok ? { ok: true } : { error: "Could not sign out." });
    }
    sendJson(res, 400, { error: "Unknown authentication action." });
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Authentication is unavailable." });
  }
}
