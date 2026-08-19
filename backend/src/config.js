import { existsSync, readFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const backendRoot = resolve(__dirname, "..");

function loadEnvFile(path) {
  if (!existsSync(path)) return;

  const lines = readFileSync(path, "utf8").split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#") || !trimmed.includes("=")) continue;

    const [rawKey, ...rawValueParts] = trimmed.split("=");
    const key = rawKey.trim();
    const value = rawValueParts.join("=").trim().replace(/^['"]|['"]$/g, "");
    if (!(key in process.env)) {
      process.env[key] = value;
    }
  }
}

loadEnvFile(resolve(backendRoot, ".env"));
loadEnvFile(resolve(backendRoot, "..", ".env"));

export const config = {
  backendRoot,
  port: Number(process.env.PORT || 8787),
  corsOrigin: process.env.CORS_ORIGIN || "http://localhost:5173",
  shopify: {
    storeDomain: process.env.SHOPIFY_STORE_DOMAIN || process.env.VITE_SHOPIFY_STORE_DOMAIN,
    storefrontToken: process.env.SHOPIFY_STOREFRONT_PUBLIC_TOKEN || process.env.VITE_SHOPIFY_STOREFRONT_PUBLIC_TOKEN,
    apiVersion: process.env.SHOPIFY_API_VERSION || process.env.VITE_SHOPIFY_API_VERSION || "2026-04",
    webhookSecret: process.env.SHOPIFY_WEBHOOK_SECRET || "",
  },
};
