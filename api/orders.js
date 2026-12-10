import { getQueryParam, handleOptions, readJsonBody, sendJson } from "../serverless/http.js";
import { store } from "../serverless/supabase.js";
import { requireUser } from "../serverless/auth.js";

const ORDER_STATUSES = [
  "Order received",
  "Design started",
  "Printing started",
  "Printing finished",
  "Shipped",
  "Delivered",
];

export default async function handler(req, res) {
  if (handleOptions(req, res)) return;

  try {
    const user = await requireUser(req, res, req.method === "PATCH" ? ["admin"] : ["admin", "general_user"]);
    if (!user) return;
    if (req.method === "GET") {
      const appCartId = getQueryParam(req, "app_cart_id").trim();
      const orders = await store.listOrders({ appCartId, userId: user.role === "admin" ? null : user.id });
      sendJson(res, 200, { orders });
      return;
    }

    if (req.method === "PATCH") {
      const body = await readJsonBody(req);
      const status = String(body.status || "").trim();
      const appCartId = String(body.appCartId || body.app_cart_id || "").trim();
      const appOrderId = String(body.appOrderId || body.app_order_id || "").trim();

      if (!ORDER_STATUSES.includes(status)) {
        sendJson(res, 400, { error: "A valid order status is required." });
        return;
      }

      if (!appCartId && !appOrderId) {
        sendJson(res, 400, { error: "appCartId or appOrderId is required." });
        return;
      }

      const result = await store.updateOrderStatus({ appCartId, appOrderId, status });
      sendJson(res, 200, { ok: true, ...result });
      return;
    }

    sendJson(res, 405, { error: `Method ${req.method} is not allowed.` });
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: error.message || "Internal server error" });
  }
}
