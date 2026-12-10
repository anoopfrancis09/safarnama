import "../backend/src/config.js";
import { createClient } from "@supabase/supabase-js";
import { config, requireSupabaseConfig } from "../serverless/config.js";

const email = "admin_muse@musealbums.com";
const password = process.env.ADMIN_PASSWORD;
if (!password) throw new Error("Set ADMIN_PASSWORD to the initial password before running this script.");
requireSupabaseConfig();

const supabase = createClient(config.supabase.url, config.supabase.serviceRoleKey, {
  auth: { autoRefreshToken: false, persistSession: false },
});

const { data: existing, error: lookupError } = await supabase.from("users").select("id").eq("email", email).maybeSingle();
if (lookupError) throw lookupError;
if (existing) throw new Error("The admin email already exists. No existing password or role was changed.");

const { data, error } = await supabase.auth.admin.createUser({
  email,
  password,
  email_confirm: true,
  user_metadata: { full_name: "admin_muse" },
});
if (error) throw error;

const { data: profile, error: roleError } = await supabase.from("users")
  .update({ role: "admin", full_name: "admin_muse" })
  .eq("id", data.user.id)
  .select("id,role")
  .single();
if (roleError || profile?.role !== "admin") {
  throw new Error(`Auth user ${data.user.id} was created, but admin promotion failed. Check the users migration and promote this ID manually.`);
}

console.log(`Created admin_muse (${email}) with admin role.`);
