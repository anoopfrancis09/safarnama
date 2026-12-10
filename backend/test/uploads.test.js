import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import http from "node:http";
import { test } from "node:test";

// Exercise the local routes without writing to the real storage or database.
test("local backend supports photo upload, previews, and upload failures", async (t) => {
  const calls = [];
  const userId = "dddddddd-dddd-4ddd-8ddd-dddddddddddd";
  const authHeader = { Authorization: "Bearer valid" };
  let failSigning = false;
  const upstream = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    calls.push({ method: req.method, path: req.url, body: Buffer.concat(chunks) });
    res.setHeader("Content-Type", "application/json");
    if (req.url === "/auth/v1/user") {
      res.end(JSON.stringify({ id: userId }));
    } else if (req.url.startsWith("/rest/v1/users")) {
      res.end(JSON.stringify([{ id: userId, role: "general_user" }]));
    } else if (req.url.startsWith("/storage/v1/object/upload/sign/")) {
      res.statusCode = failSigning ? 400 : 200;
      res.end(JSON.stringify(failSigning ? { message: "Bucket not found" } : { url: "/object/upload/sign/album-photos/test/photo.png?token=test" }));
    } else if (req.url.startsWith("/storage/v1/object/sign/")) {
      res.end(JSON.stringify({ signedURL: "/object/sign/album-photos/test/photo.png?token=preview" }));
    } else {
      res.end(JSON.stringify([]));
    }
  });
  upstream.listen(0, "127.0.0.1");
  await once(upstream, "listening");
  t.after(() => upstream.close());
  const child = spawn(process.execPath, ["backend/src/server.js"], {
    env: { ...process.env, PORT: "0", SUPABASE_URL: `http://127.0.0.1:${upstream.address().port}`, SUPABASE_SECRET_KEY: "sb_secret_test", SUPABASE_SERVICE_ROLE_KEY: "sb_publishable_wrong", SUPABASE_STORAGE_BUCKET: "album-photos" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  t.after(() => child.kill());
  const output = await new Promise((resolve, reject) => {
    child.stdout.once("data", (data) => resolve(String(data)));
    child.once("exit", (code) => reject(new Error(`Backend exited: ${code}`)));
    child.once("error", reject);
  });
  const base = output.match(/http:\/\/localhost:\d+/)[0];
  const signed = await fetch(`${base}/api/upload-url`, {
    method: "POST", headers: { "Content-Type": "application/json", ...authHeader },
    body: JSON.stringify({ path: "test/photo.png", fileName: "photo.png", contentType: "image/png", size: 4 }),
  });
  assert.equal(signed.status, 200);
  assert.match((await signed.json()).uploadUrl, /\/storage\/v1\/object\/upload\/sign\//);
  assert.ok(calls.some((call) => call.path.includes(`/users/${userId}/test/photo.png`)));
  assert.ok(calls.some((call) => call.path.startsWith("/rest/v1/album_assets")));
  const preview = await fetch(`${base}/api/photo-url?path=test/photo.png`, { headers: authHeader });
  assert.equal(preview.status, 200);
  assert.match((await preview.json()).signedUrl, /token=preview/);
  const uploaded = await fetch(`${base}/api/upload-asset`, {
    method: "POST", headers: { "x-storage-path": `users/${userId}/test/photo.png`, "content-type": "image/png", ...authHeader }, body: Buffer.from([1, 2, 3, 4]),
  });
  assert.equal(uploaded.status, 200);
  assert.deepEqual(calls.find((call) => call.path === `/storage/v1/object/album-photos/users/${userId}/test/photo.png`).body, Buffer.from([1, 2, 3, 4]));
  assert.equal((await fetch(`${base}/api/upload-url`)).status, 405);
  assert.equal((await fetch(`${base}/api/upload-asset`, { method: "POST", headers: authHeader })).status, 400);
  failSigning = true;
  const failed = await fetch(`${base}/api/upload-url`, { method: "POST", headers: authHeader, body: "{}" });
  assert.equal(failed.status, 500);
  assert.equal((await failed.json()).error, "Bucket not found");
});
