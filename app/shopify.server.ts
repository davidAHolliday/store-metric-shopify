import "dotenv/config";
import "@shopify/shopify-app-remix/adapters/node";
import {
  ApiVersion,
  AppDistribution,
  shopifyApp,
} from "@shopify/shopify-app-remix/server";
import { PrismaSessionStorage } from "@shopify/shopify-app-session-storage-prisma";
import prisma from "./db.server";
import { backfillStore } from "./lib/ingest.server";

// Secrets are NEVER hardcoded here:
//   SHOPIFY_MM_CLIENT_ID  — Partner app client id
//   SHOPIFY_MM_SECRET     — Partner app client secret (see .env.example)
//   SHOPIFY_MM_DEV_STORE  — dev store, e.g. research-engine.myshopify.com
// Values are provided via `.env` (gitignored) or the process environment.
const CLIENT_ID = process.env.SHOPIFY_MM_CLIENT_ID!;
const SECRET = process.env.SHOPIFY_MM_SECRET;
const APP_URL = process.env.SHOPIFY_APP_URL || "http://localhost:6833";

if (!CLIENT_ID || !SECRET) {
  throw new Error(
    "Missing SHOPIFY_MM_CLIENT_ID / SHOPIFY_MM_SECRET. Copy .env.example to .env and fill in values.",
  );
}

// Spec pins api version 2026-10. Cast is safe: ApiVersion is a string enum and
// the Admin REST/GraphQL endpoints accept any published version string, even
// when the installed SDK snapshot predates it.
const API_VERSION = "2026-10" as (typeof ApiVersion)[keyof typeof ApiVersion];

const shopify = shopifyApp({
  apiKey: CLIENT_ID,
  apiSecretKey: SECRET,
  apiVersion: API_VERSION,
  scopes: (process.env.SCOPES || "read_orders,read_products").split(","),
  appUrl: APP_URL,
  authPathPrefix: "/auth",
  // Mirror AppProvider's embedded stance (M2.2). When MM_EMBEDDED!=1 the app
  // runs standalone: server skips bounce-page/id_token handling so /app renders
  // directly. M3 restores embedding (set MM_EMBEDDED=1).
  isEmbeddedApp: process.env.MM_EMBEDDED === "1",
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  future: {
    // Temporarily disabled to force classic OAuth consent grant: token-exchange
    // flow silently keeps PRE-EXISTING scope grants, so newly-added read_orders
    // and Protected Customer Data approval never reach the merchant. Restore
    // after re-consent completes (M3 prep). See commit msg.
    // unstable_newEmbeddedAuthStrategy: true,
    expiringOfflineAccessTokens: true,
  },
  ...(process.env.SHOP_CUSTOM_DOMAIN
    ? { customShopDomains: [process.env.SHOP_CUSTOM_DOMAIN] }
    : {}),
  hooks: {
    // Runs on every OAuth grant (fresh install / reconnect). The only moment
    // we're guaranteed a fresh access token for the shop: register webhook
    // subscriptions at the current app URL and backfill recent orders so the
    // dashboard has data the very first time it renders.
    afterAuth: async ({ session }) => {
      try {
        await shopify.registerWebhooks({ session });
        const bf = await backfillStore(session.shop, session.accessToken!);
        console.log(
          `[afterAuth] ${session.shop}: webhooks registered (sdk) + backfilled ${bf.orders} orders`,
        );
      } catch (err) {
        // Never block install completion; the dashboard bootstraps lazily too
        // (ensureWebhooks fallback) and surfaces a designed banner if it can't.
        console.error(`[afterAuth] bootstrap for ${session.shop} failed:`, err);
      }
    },
  },
});

export default shopify;
export const apiVersion = "2026-10";
export const DEV_STORE =
  process.env.SHOPIFY_MM_DEV_STORE || "research-engine.myshopify.com";
export const addDocumentResponseHeaders = shopify.addDocumentResponseHeaders;
export const authenticate = shopify.authenticate;
export const unauthenticated = shopify.unauthenticated;
export const login = shopify.login;
export const registerWebhooks = shopify.registerWebhooks;
export const sessionStorage = shopify.sessionStorage;
