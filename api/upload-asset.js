import { handleOptions, readRawBody, requireMethod, sendJson } from "../serverless/http.js";
import { DEFAULT_BUCKET, createSignedReadUrl, uploadObject } from "../serverless/storage.js";
import { store } from "../serverless/supabase.js";
import { requireUser } from "../serverless/auth.js";

export const config = {
  api: {
    bodyParser: false,
  },
};

function headerValue(req, name) {
  const value = req.headers[name.toLowerCase()];
  return Array.isArray(value) ? value[0] : value;
}

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;
  if (!requireMethod(req, res, "POST")) return;

  try {
    const user = await requireUser(req, res, ["general_user"]);
    if (!user) return;
    const bucket = headerValue(req, "x-storage-bucket") || DEFAULT_BUCKET;
    const path = headerValue(req, "x-storage-path");
    const fileName = headerValue(req, "x-file-name") || path?.split("/").pop();
    const contentType = headerValue(req, "content-type") || "application/octet-stream";

    if (!path) {
      sendJson(res, 400, { error: "x-storage-path is required." });
      return;
    }
    if (bucket !== DEFAULT_BUCKET || !path.startsWith(`users/${user.id}/`)) {
      sendJson(res, 403, { error: "You can only upload to your own photo folder." });
      return;
    }

    const rawBody = await readRawBody(req);
    await uploadObject({
      bucket,
      path,
      bytes: rawBody,
      contentType,
      upsert: true,
    });

    await store.saveAlbumAssets({
      bucket,
      storagePath: path,
      fileName,
      contentType,
      size: rawBody.length,
    });

    const preview = await createSignedReadUrl({ bucket, path });
    sendJson(res, 200, {
      bucket,
      path,
      signedUrl: preview.signedUrl,
    });
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: error.message || "Internal server error" });
  }
}

