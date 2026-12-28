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
import { syncSubscriptionFromShopify } from "./lib/billing.server";
import { orgIdFor, userIdFromRemixSession } from "./lib/billing";

/** Session → merchant-org partition key (M3; pure resolver in lib/billing). */
function orgIdForSessionLike(session: unknown) {
  const shop = (session as { shop?: string } | null)?.shop ?? "";
  return orgIdFor({ shop, userId: userIdFromRemixSession(session) });
}

// Secrets are NEVER hardcoded here:
//   SHOPIFY_MM_CLIENT_ID  — Partner app client id
//   SHOPIFY_MM_SECRET     — Partner app client secret (see .env.example)
//   SHOPIFY_MM_DEV_STORE  — dev store, e.g. research-engine.myshopify.com
// Values are provided via `.env` (gitignored) or the process environment.
const CLIENT_ID = process.env.SHOPIFY_MM_CLIENT_ID!;
const SECRET = process.env.SHOPIFY_MM_SECRET;

/** Shared scope list (used by the shopifyApp config). */
export const APP_SCOPES = (process.env.SCOPES || "read_orders,read_products").split(",");
const APP_URL = process.env.SHOPIFY_APP_URL || "http://localhost:6833";

if (!CLIENT_ID || !SECRET) {
  throw new Error(
    "Missing SHOPIFY_MM_CLIENT_ID / SHOPIFY_MM_SECRET. Copy .env.example to .env and fill in values.",
  );
}

// A3: ONE embedded configuration, shared by the server SDK and AppProvider.
// Fail closed in production — an accidentally standalone build reintroduces
// the third-party-cookie login loop this app was migrated to fix.
export const IS_EMBEDDED = process.env.MM_EMBEDDED === "1";

if (process.env.NODE_ENV === "production" && !IS_EMBEDDED) {
  throw new Error("MultiStore Metrics production requires MM_EMBEDDED=1");
}

// A3: fail startup on a missing/stale/localhost app URL in production rather
// than silently falling back — the app URL drives OAuth callbacks and CSP.
if (
  process.env.NODE_ENV === "production" &&
  (!APP_URL || APP_URL.includes("localhost"))
) {
  throw new Error(
    "MultiStore Metrics production requires a valid HTTPS SHOPIFY_APP_URL",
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
  scopes: APP_SCOPES,
  appUrl: APP_URL,
  authPathPrefix: "/auth",
  // A3: single embedded configuration — must match AppProvider in app.tsx.
  isEmbeddedApp: IS_EMBEDDED,
  sessionStorage: new PrismaSessionStorage(prisma),
  distribution: AppDistribution.AppStore,
  future: {
    // M4.26 (Dec 28): ENABLED — required for embedded apps. Classic auth-code
    // flow sets the session cookie inside the admin iframe (third-party
    // context) which Chrome blocks, so the session never survives to the next
    // load ("refused to connect" / login loop). Token exchange rides the
    // Authorization header — no cookie dependency. Scope-consent caveat was
    // resolved by full uninstall/reinstall re-consent during M4 review.
    unstable_newEmbeddedAuthStrategy: true,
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
        const bf = await backfillStore(session.shop, session.accessToken!, {
          merchantOrgId: orgIdForSessionLike(session),
        });
        // M3: refresh the billing mirror at (re)install — works even before the
        // TOML-declared app/subscriptions/update subscription delivers, and is
        // what recreates Free state cleanly after the jubilee purge.
        let planSync = "skipped";
        try {
          const { synced, plan } = await syncSubscriptionFromShopify(session.shop, session.accessToken!);
          planSync = synced ? `synced(${plan})` : "no-active-sub";
        } catch (err) {
          planSync = `failed: ${err instanceof Error ? err.message.slice(0, 80) : "?"}`;
        }
        console.log(
          `[afterAuth] ${session.shop}: webhooks registered (sdk) + backfilled ${bf.orders} orders + billing ${planSync}`,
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

// ---------------------------------------------------------------------------
// A3: single auth path — pass through to authenticate.admin. The M2.4
// standalone loop-breaker (serve a stored offline session when the
// shopify_app_session cookie is absent) is removed: catching an SDK redirect
// and returning a DB session based on an unverified cookie-name check is not a
// safe identity proof, and embedded token exchange makes it unnecessary.
// Callers keep importing this name so routes are unchanged.
export async function authenticateStandaloneAdmin(request: Request) {
  return authenticate.admin(request);
}
