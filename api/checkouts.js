import { handleOptions, requireMethod, sendJson } from "../serverless/http.js";
import { store } from "../serverless/supabase.js";
import { requireUser } from "../serverless/auth.js";

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (!requireMethod(req, res, "GET")) return;

  try {
    const user = await requireUser(req, res);
    if (!user) return;
    const checkouts = await store.listCheckouts({ userId: user.role === "admin" ? null : user.id });
    sendJson(res, 200, { checkouts });
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: error.message || "Internal server error" });
  }
}
