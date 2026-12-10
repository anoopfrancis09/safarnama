# Safarnama Backend

Small Node backend for Shopify checkout creation and order webhooks.

## What It Does

- `POST /api/checkout`
  - receives cart items from the React app
  - creates a Shopify Storefront cart
  - creates a unique Safarnama order id like `sf-20260627-a1b2c3d4e5`
  - adds `app_cart_id` and `app_order_id` to cart and line attributes
  - stores the pending checkout in Supabase
  - returns Shopify's hosted checkout URL

- `POST /api/shopify/webhooks/orders-paid`
  - receives paid order webhooks from Shopify
  - verifies the Shopify HMAC when `SHOPIFY_WEBHOOK_SECRET` is configured
  - stores the completed order in Supabase
  - links it back to the checkout using `app_cart_id`
  - stores the Safarnama `app_order_id` on the order record

- `GET /api/orders`
  - returns stored Supabase orders

- `GET /api/order-status?app_order_id=sf-...`
  - returns the stored checkout and/or paid Shopify order for the Safarnama order id
  - returns `{ "found": false }` when no Supabase record exists

- `GET /api/checkouts`
  - returns stored Supabase checkout attempts

## Database

Supabase is the only supported backend database.

## Run Locally

Requires Node.js 20+.

1. Copy env file:

```bash
cp backend/.env.example backend/.env
```

2. Fill in `backend/.env`.

For local checkout testing, these are enough:

```env
PORT=8787
CORS_ORIGIN=http://localhost:5173
SHOPIFY_STORE_DOMAIN=safarnama-books.myshopify.com
SHOPIFY_STOREFRONT_PUBLIC_TOKEN=...
SHOPIFY_API_VERSION=2026-04
SUPABASE_URL=https://your-project.supabase.co
SUPABASE_SERVICE_ROLE_KEY=...
SUPABASE_STORAGE_BUCKET=album-photos
```

3. Start backend:

```bash
cd backend
npm run dev
```

4. Start frontend separately:

```bash
npm run dev
```

The frontend defaults to `http://localhost:8787` for backend calls. To change it, set this in the frontend `.env`:

```env
VITE_API_BASE_URL=http://localhost:8787
```

## Testing Webhooks Locally

Shopify needs a public URL to send webhooks to your local machine. Use a tunnel such as ngrok or Cloudflare Tunnel:

```bash
ngrok http 8787
```

Then configure Shopify webhook URLs:

```text
https://YOUR-TUNNEL-DOMAIN/api/shopify/webhooks/orders-paid
https://YOUR-TUNNEL-DOMAIN/api/shopify/webhooks/orders-create
```

Set `SHOPIFY_WEBHOOK_SECRET` in `backend/.env` before using public webhooks.

## Supabase Shape

Create tables equivalent to:

```sql
create table checkouts (
  app_cart_id text primary key,
  app_order_id text unique,
  shopify_cart_id text,
  checkout_url text,
  status text,
  items jsonb,
  metadata jsonb,
  created_at timestamptz default now(),
  updated_at timestamptz
);

create table orders (
  shopify_order_id text primary key,
  app_cart_id text,
  app_order_id text,
  order_name text,
  order_number text,
  email text,
  financial_status text,
  status text,
  currency text,
  total_price numeric,
  subtotal_price numeric,
  payload jsonb,
  created_at timestamptz,
  processed_at timestamptz
);

create table webhook_events (
  webhook_id text primary key,
  topic text,
  app_cart_id text,
  app_order_id text,
  payload jsonb,
  received_at timestamptz default now()
);
```

## Studio autosave

`GET/POST /api/design-draft?id=<UUID>` restores and saves editable designs, including
names, product selections, layouts, text, and uploaded photo references. Create a
private Supabase Storage bucket named `studio-drafts`, allowing `application/json`
(up to 4 MB per draft). Override the bucket with `SUPABASE_DRAFT_BUCKET` if needed.
The API uses the existing server-only Supabase credentials.

The studio saves a local recovery copy on each edit and serializes cloud writes,
retrying failures when connectivity returns or every 15 seconds. The Saved time
comes from a successful server response. Refreshing restores the draft and renews
photo URLs. Photo files must finish uploading before they can be restored.
Draft IDs in studio URLs are unguessable editing capabilities; keep those links
private until account-based draft ownership is implemented.
