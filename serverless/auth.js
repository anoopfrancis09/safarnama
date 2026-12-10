import { config, requireSupabaseConfig } from "./config.js";
import { sendJson } from "./http.js";

export async function requestUser(req) {
  requireSupabaseConfig();
  const match = String(req.headers.authorization || "").match(/^Bearer\s+(.+)$/i);
  if (!match) return null;
  const token = match[1];
  const base = config.supabase.url.replace(/\/$/, "");
  const verified = await fetch(`${base}/auth/v1/user`, {
    headers: { apikey: config.supabase.serviceRoleKey, Authorization: `Bearer ${token}` },
    cache: "no-store",
  });
  if (!verified.ok) return null;
  const authUser = await verified.json();
  if (!authUser?.id) return null;

  const profileResponse = await fetch(`${base}/rest/v1/users?id=eq.${encodeURIComponent(authUser.id)}&select=id,email,full_name,role&limit=1`, {
    headers: { apikey: config.supabase.serviceRoleKey, Authorization: `Bearer ${config.supabase.serviceRoleKey}` },
    cache: "no-store",
  });
  if (!profileResponse.ok) throw new Error("Could not verify account permissions.");
  const [profile] = await profileResponse.json();
  return profile || null;
}

export async function requireUser(req, res, allowedRoles = ["general_user", "admin"]) {
  const user = await requestUser(req);
  if (!user) {
    sendJson(res, 401, { error: "Please sign in to continue." });
    return null;
  }
  if (!allowedRoles.includes(user.role)) {
    sendJson(res, 403, { error: "This account cannot access this feature." });
    return null;
  }
  return user;
}
