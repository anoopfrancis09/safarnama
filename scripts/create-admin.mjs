import "../backend/src/config.js";
import { config, requireSupabaseConfig } from "../serverless/config.js";

const email = "admin_muse@musealbums.com";
const password = process.env.ADMIN_PASSWORD;
if (!password) throw new Error("Set ADMIN_PASSWORD to the initial password before running this script.");
requireSupabaseConfig();

const base = config.supabase.url.replace(/\/$/, "");
const key = config.supabase.serviceRoleKey;
const headers = { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" };
async function request(path, options = {}) {
  const response = await fetch(`${base}${path}`, { ...options, headers: { ...headers, ...options.headers } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.message || data.msg || data.error_description || `Supabase returned HTTP ${response.status}.`);
  return data;
}

const existing = await request(`/rest/v1/users?email=eq.${encodeURIComponent(email)}&select=id,role&limit=1`);
if (existing.length) throw new Error(`The admin email already exists with role ${existing[0].role}. No existing password or role was changed.`);

const user = await request("/auth/v1/admin/users", {
  method: "POST",
  body: JSON.stringify({ email, password, email_confirm: true, user_metadata: { full_name: "admin_muse" } }),
});

let profile;
try {
  [profile] = await request(`/rest/v1/users?id=eq.${encodeURIComponent(user.id)}&select=id,role`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ role: "admin", full_name: "admin_muse" }),
  });
} catch (error) {
  throw new Error(`Auth user ${user.id} was created, but admin promotion failed: ${error.message} Promote this ID manually.`);
}
if (profile?.role !== "admin") {
  throw new Error(`Auth user ${user.id} was created, but admin promotion failed. Check the users migration and promote this ID manually.`);
}

console.log(`Created admin_muse (${email}) with admin role.`);
