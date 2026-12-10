import { handleOrderWebhook } from "../../../serverless/handleOrderWebhook.js";
import { sendJson } from "../../../serverless/http.js";

export { config } from "../../../serverless/handleOrderWebhook.js";

export default async function handler(req, res) {
  if (req.method !== "POST") {
    sendJson(res, 405, { error: `Method ${req.method} is not allowed.` });
    return;
  }
  const topic = String(req.headers["x-shopify-topic"] || "").toLowerCase();
  if (topic !== "orders/create" && topic !== "orders/paid") {
    sendJson(res, 400, { error: "Unsupported Shopify webhook topic." });
    return;
  }
  await handleOrderWebhook(req, res, topic);
}
