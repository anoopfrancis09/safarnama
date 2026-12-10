import { randomUUID } from "node:crypto";
import http from "node:http";
import { URL } from "node:url";
import { config } from "./config.js";
import { mapShopifyOrder } from "./orderMapper.js";
import { createShopifyCart, verifyShopifyWebhook } from "./shopify.js";
import { createStore } from "./storage/index.js";
import { createSignedReadUrl, DEFAULT_BUCKET } from "../../serverless/storage.js";
import designDraftHandler from "../../api/design-draft.js";
import uploadUrlHandler from "../../api/upload-url.js";
import uploadAssetHandler from "../../api/upload-asset.js";
import checkoutHandler from "../../api/checkout.js";
import ordersHandler from "../../api/orders.js";
import checkoutsHandler from "../../api/checkouts.js";
import assetsHandler from "../../api/assets.js";
import orderStatusHandler from "../../api/order-status.js";
import photoUrlHandler from "../../api/photo-url.js";
import authHandler from "../../api/auth.js";

// Reuse the deployed upload handlers with Node's native HTTP response.
function runApiHandler(handler, req, res) {
  res.status = (status) => {
    res.statusCode = status;
    return res;
  };
  res.json = (body) => {
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(body));
  };
  return handler(req, res);
}

const store = createStore();

function createSafarnamaOrderId() {
  const date = new Date().toISOString().slice(0, 10).replaceAll("-", "");
  const suffix = randomUUID().replaceAll("-", "").slice(0, 10);
  return `sf-${date}-${suffix}`;
}

function sendJson(res, status, body, headers = {}) {
  res.writeHead(status, {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": config.corsOrigin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type, X-Storage-Bucket, X-Storage-Path, X-File-Name, X-Shopify-Hmac-Sha256, X-Shopify-Topic, X-Shopify-Webhook-Id",
    "Access-Control-Allow-Methods": "GET,POST,PATCH,OPTIONS",
    ...headers,
  });
  res.end(JSON.stringify(body));
}

const ORDER_STATUSES = [
  "Order received",
  "Design started",
  "Printing started",
  "Printing finished",
  "Shipped",
  "Delivered",
];

function readRawBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

async function readJson(req) {
  const raw = await readRawBody(req);
  if (!raw.length) return {};
  return JSON.parse(raw.toString("utf8"));
}

async function handleCheckout(req, res) {
  const body = await readJson(req);
  const items = body.items || [];
  const appCartId = body.appCartId || randomUUID();
  const appOrderId = body.appOrderId || createSafarnamaOrderId();
  const cart = await createShopifyCart({ items, appCartId, appOrderId });

  const record = {
    appCartId,
    appOrderId,
    shopifyCartId: cart.id,
    checkoutUrl: cart.checkoutUrl,
    status: "checkout_created",
    items,
    createdAt: new Date().toISOString(),
  };
  await store.saveCheckout(record);

  sendJson(res, 200, {
    appCartId,
    appOrderId,
    checkoutUrl: cart.checkoutUrl,
    shopifyCartId: cart.id,
  });
}

async function handleWebhook(req, res, topicFromPath) {
  const rawBody = await readRawBody(req);
  const hmac = req.headers["x-shopify-hmac-sha256"];
  const verification = verifyShopifyWebhook(rawBody, hmac);

  if (!verification.ok) {
    sendJson(res, 401, { error: verification.reason });
    return;
  }

  const webhookId = req.headers["x-shopify-webhook-id"] || randomUUID();
  if (await store.hasWebhookEvent(webhookId)) {
    sendJson(res, 200, { ok: true, duplicate: true });
    return;
  }

  const topic = req.headers["x-shopify-topic"] || topicFromPath;
  const payload = JSON.parse(rawBody.toString("utf8"));
  const order = mapShopifyOrder(payload, topic);

  await store.saveWebhookEvent({
    webhookId,
    topic,
    receivedAt: new Date().toISOString(),
    hmacSkipped: verification.skipped || false,
    shopifyOrderId: order.shopifyOrderId,
    appCartId: order.appCartId,
    appOrderId: order.appOrderId,
  });
  await store.saveOrder(order);

  if (order.appCartId) {
    await store.updateCheckout(order.appCartId, {
      status: topic === "orders/paid" ? "paid" : "order_created",
      appOrderId: order.appOrderId,
      shopifyOrderId: order.shopifyOrderId,
      orderName: order.orderName,
    });
  }

  sendJson(res, 200, { ok: true });
}

async function handleOrders(req, res, url) {
  if (req.method === "PATCH") {
    const body = await readJson(req);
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

  const appCartId = url.searchParams.get("app_cart_id") || "";
  const orders = await store.listOrders({ appCartId });
  sendJson(res, 200, { orders });
}

async function handleCheckouts(_req, res) {
  const checkouts = await store.listCheckouts();
  sendJson(res, 200, { checkouts });
}

async function handleAssets(_req, res) {
  const assets = await store.listAlbumAssets();
  sendJson(res, 200, { assets });
}

async function handlePhotoUrl(_req, res, url) {
  const path = (url.searchParams.get("path") || "").trim();
  const bucket = (url.searchParams.get("bucket") || "").trim() || DEFAULT_BUCKET;

  if (!path) {
    sendJson(res, 400, { error: "path is required." });
    return;
  }

  const result = await createSignedReadUrl({ bucket, path });
  sendJson(res, 200, result);
}

async function handleOrderStatus(_req, res, url) {
  const appOrderId = (url.searchParams.get("app_order_id") || "").trim();

  if (!appOrderId) {
    sendJson(res, 400, { error: "app_order_id is required." });
    return;
  }

  const result = await store.findOrderStatus(appOrderId);
  sendJson(res, 200, {
    found: Boolean(result.order || result.checkout),
    appOrderId,
    order: result.order,
    checkout: result.checkout,
  });
}

const server = http.createServer(async (req, res) => {
  try {
    if (req.method === "OPTIONS") {
      sendJson(res, 204, {});
      return;
    }

    const url = new URL(req.url, `http://${req.headers.host}`);

    if (url.pathname === "/api/design-draft") {
      await runApiHandler(designDraftHandler, req, res);
      return;
    }

    if (url.pathname === "/api/auth") {
      await runApiHandler(authHandler, req, res);
      return;
    }

    if (url.pathname === "/api/upload-url") {
      await runApiHandler(uploadUrlHandler, req, res);
      return;
    }

    if (url.pathname === "/api/upload-asset") {
      await runApiHandler(uploadAssetHandler, req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/photo-url") {
      await runApiHandler(photoUrlHandler, req, res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/checkout") {
      await runApiHandler(checkoutHandler, req, res);
      return;
    }

    if ((req.method === "GET" || req.method === "PATCH") && url.pathname === "/api/orders") {
      await runApiHandler(ordersHandler, req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/checkouts") {
      await runApiHandler(checkoutsHandler, req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/assets") {
      await runApiHandler(assetsHandler, req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/order-status") {
      await runApiHandler(orderStatusHandler, req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/health") {
      sendJson(res, 200, { ok: true, storage: "supabase" });
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/checkout") {
      await handleCheckout(req, res);
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/shopify/webhooks/orders-paid") {
      await handleWebhook(req, res, "orders/paid");
      return;
    }

    if (req.method === "POST" && url.pathname === "/api/shopify/webhooks/orders-create") {
      await handleWebhook(req, res, "orders/create");
      return;
    }

    if ((req.method === "GET" || req.method === "PATCH") && url.pathname === "/api/orders") {
      await handleOrders(req, res, url);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/checkouts") {
      await handleCheckouts(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/assets") {
      await handleAssets(req, res);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/photo-url") {
      await handlePhotoUrl(req, res, url);
      return;
    }

    if (req.method === "GET" && url.pathname === "/api/order-status") {
      await handleOrderStatus(req, res, url);
      return;
    }

    sendJson(res, 404, { error: "Not found" });
  } catch (error) {
    console.error(error);
    sendJson(res, 500, { error: error.message || "Internal server error" });
  }
});

server.listen(config.port, () => {
  console.log(`Safarnama backend listening on http://localhost:${server.address().port}`);
});
