import assert from "node:assert/strict";
import { test } from "node:test";

process.env.SUPABASE_URL = "https://example.supabase.co";
process.env.SUPABASE_SECRET_KEY = "sb_secret_test";
process.env.SHOPIFY_STORE_DOMAIN = "example.myshopify.com";
process.env.SHOPIFY_STOREFRONT_PUBLIC_TOKEN = "test";

const [{ default: checkoutHandler }, { default: assetsHandler }, { default: ordersHandler }, { default: draftHandler }, { store }, { default: authHandler }] = await Promise.all([
  import("../../api/checkout.js"), import("../../api/assets.js"), import("../../api/orders.js"), import("../../api/design-draft.js"), import("../../serverless/supabase.js"), import("../../api/auth.js"),
]);

function response() {
  const res = {
    setHeader() {},
    status(status) { this.statusCode = status; return this; },
    json(body) { this.body = body; return this; },
  };
  return res;
}

test("admin and order APIs reject missing or wrong roles", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  globalThis.fetch = async (url) => {
    if (url.endsWith("/auth/v1/user")) return Response.json({ id });
    if (url.includes("/rest/v1/users")) return Response.json([{ id, role: "general_user" }]);
    throw new Error(`Unexpected upstream request: ${url}`);
  };

  const guest = response();
  await ordersHandler({ method: "GET", headers: {}, query: {} }, guest);
  assert.equal(guest.statusCode, 401);

  const customerOnAdmin = response();
  await assetsHandler({ method: "GET", headers: { authorization: "Bearer valid" } }, customerOnAdmin);
  assert.equal(customerOnAdmin.statusCode, 403);

  globalThis.fetch = async (url) => {
    if (url.endsWith("/auth/v1/user")) return Response.json({ id });
    if (url.includes("/rest/v1/users")) return Response.json([{ id, role: "admin" }]);
    throw new Error(`Admin reached Shopify: ${url}`);
  };
  const adminOnCheckout = response();
  await checkoutHandler({ method: "POST", headers: { authorization: "Bearer valid" }, body: { items: [{}] } }, adminOnCheckout);
  assert.equal(adminOnCheckout.statusCode, 403);
});

test("server login returns a Supabase session and registration cannot choose an admin role", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const requests = [];
  globalThis.fetch = async (url, options) => {
    requests.push({ url, body: JSON.parse(options.body) });
    return Response.json({ access_token: "access", refresh_token: "refresh", expires_in: 3600, user: { id: "user-1" } });
  };

  const login = response();
  await authHandler({ method: "POST", headers: {}, body: { action: "login", email: " A@EXAMPLE.COM ", password: "password123" } }, login);
  assert.equal(login.statusCode, 200);
  assert.equal(login.body.access_token, "access");
  assert.equal(requests[0].body.email, "a@example.com");
  assert.match(requests[0].url, /grant_type=password$/);

  const register = response();
  await authHandler({ method: "POST", headers: {}, body: { action: "register", email: "a@example.com", password: "password123", full_name: "A", role: "admin" } }, register);
  assert.equal(register.statusCode, 200);
  assert.equal(requests[1].body.data.full_name, "A");
  assert.equal(requests[1].body.data.role, undefined);
  assert.match(requests[1].url, /\/signup$/);
});

test("checkout ignores supplied ownership IDs and stores the verified customer ID", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const id = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb";
  let savedCheckout;
  globalThis.fetch = async (url, options = {}) => {
    if (url.endsWith("/auth/v1/user")) return Response.json({ id });
    if (url.includes("/rest/v1/users")) return Response.json([{ id, role: "general_user" }]);
    if (url.includes("/graphql.json")) return Response.json({ data: { cartCreate: { cart: { id: "gid://shopify/Cart/test", checkoutUrl: "https://example.myshopify.com/checkout" }, userErrors: [] } } });
    if (url.includes("/rest/v1/checkouts")) {
      savedCheckout = JSON.parse(options.body);
      return Response.json([savedCheckout]);
    }
    throw new Error(`Unexpected upstream request: ${url}`);
  };
  const res = response();
  await checkoutHandler({ method: "POST", headers: { authorization: "Bearer valid" }, body: { appCartId: "spoofed", appOrderId: "spoofed", items: [{ name: "Album", variantId: "gid://shopify/ProductVariant/1", qty: 1 }] } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(savedCheckout.user_id, id);
  assert.notEqual(savedCheckout.app_cart_id, "spoofed");
  assert.notEqual(savedCheckout.app_order_id, "spoofed");
});

test("customers can request only orders filtered to their own ID", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const id = "cccccccc-cccc-4ccc-8ccc-cccccccccccc";
  let orderQuery;
  globalThis.fetch = async (url) => {
    if (url.endsWith("/auth/v1/user")) return Response.json({ id });
    if (url.includes("/rest/v1/users")) return Response.json([{ id, role: "general_user" }]);
    if (url.includes("/rest/v1/orders")) {
      orderQuery = new URL(url).searchParams;
      return Response.json([]);
    }
    throw new Error(`Unexpected upstream request: ${url}`);
  };
  const res = response();
  await ordersHandler({ method: "GET", headers: { authorization: "Bearer valid" }, query: { app_cart_id: "another-cart" } }, res);
  assert.equal(res.statusCode, 200);
  assert.equal(orderQuery.get("user_id"), `eq.${id}`);
  assert.equal(orderQuery.get("app_cart_id"), "eq.another-cart");
});

test("another customer's draft is denied before its stored design is read", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const id = "eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee";
  const anotherId = "ffffffff-ffff-4fff-8fff-ffffffffffff";
  globalThis.fetch = async (url, options = {}) => {
    if (url.endsWith("/auth/v1/user")) return Response.json({ id });
    if (url.includes("/rest/v1/users")) return Response.json([{ id, role: "general_user" }]);
    if (url.includes("/rest/v1/design_drafts") && options.method === "POST") return new Response(null, { status: 201 });
    if (url.includes("/rest/v1/design_drafts")) return Response.json([{ user_id: anotherId }]);
    throw new Error(`Unauthorized storage read: ${url}`);
  };
  const res = response();
  await draftHandler({ method: "GET", headers: { authorization: "Bearer valid" }, query: { id: "123e4567-e89b-42d3-a456-426614174000" } }, res);
  assert.equal(res.statusCode, 403);
});

test("Shopify webhook orders inherit the verified checkout owner", async (t) => {
  const originalFetch = globalThis.fetch;
  t.after(() => { globalThis.fetch = originalFetch; });
  const id = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa";
  let orderRow;
  globalThis.fetch = async (url, options = {}) => {
    if (url.includes("/rest/v1/checkouts")) return Response.json([{ user_id: id, metadata: {} }]);
    if (url.includes("/rest/v1/orders") && options.method === "POST") {
      orderRow = JSON.parse(options.body);
      return Response.json([orderRow]);
    }
    throw new Error(`Unexpected upstream request: ${url}`);
  };
  const order = await store.saveOrder({ shopifyOrderId: "shopify-1", appCartId: "cart-1", totalPrice: 100 });
  assert.equal(orderRow.user_id, id);
  assert.equal(order.userId, id);
});
