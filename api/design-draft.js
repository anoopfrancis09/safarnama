import { getQueryParam, handleOptions, readJsonBody, sendJson } from "../serverless/http.js";
import { readJsonObject, uploadObject } from "../serverless/storage.js";
import { requireUser } from "../serverless/auth.js";
import { store } from "../serverless/supabase.js";

const DRAFT_BUCKET = process.env.SUPABASE_DRAFT_BUCKET || "studio-drafts";

// The unguessable draft ID acts as a private editing link until accounts exist.
export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  res.setHeader("Cache-Control", "no-store");
  const id = getQueryParam(req, "id");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id)) {
    return sendJson(res, 400, { error: "A valid draft ID is required." });
  }
  const path = `${id}.json`;
  try {
    const user = await requireUser(req, res, ["general_user"]);
    if (!user) return;
    if (!await store.claimDesignDraft(id, user.id)) return sendJson(res, 403, { error: "This design belongs to another account." });
    if (req.method === "GET") {
      const draft = await readJsonObject({ bucket: DRAFT_BUCKET, path });
      return sendJson(res, 200, { draft });
    }
    if (req.method !== "POST") return sendJson(res, 405, { error: "Method not allowed." });
    const body = await readJsonBody(req);
    if (!body.draft || !Array.isArray(body.draft.spreads) || typeof body.draft.projectName !== "string") {
      return sendJson(res, 400, { error: "A named album design is required." });
    }
    const savedAt = new Date().toISOString();
    const draft = { ...body.draft, draftId: id, savedAt };
    await uploadObject({ bucket: DRAFT_BUCKET, path, bytes: Buffer.from(JSON.stringify(draft)), contentType: "application/json", upsert: true });
    sendJson(res, 200, { savedAt });
  } catch (error) {
    sendJson(res, 500, { error: error.message || "Could not save the design draft." });
  }
}
