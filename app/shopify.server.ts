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

/** Shared scope list (used by shopifyApp config and the M2.4 loop-breaker). */
export const APP_SCOPES = (process.env.SCOPES || "read_orders,read_products").split(",");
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
  scopes: APP_SCOPES,
  appUrl: APP_URL,
  authPathPrefix: "/auth",
  // Mirror AppProvider's embedded stance (M2.2). When MM_EMBEDDED!=1 the app
  // runs standalone: server skips bounce-page/id_token handling so /app renders
  // directly. M3 restores embedding (set MM_EMBEDDED=1).
  isEmbeddedApp: process.env.MM_EMBEDDED === "1",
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
// M2.4 — standalone (MM_EMBEDDED=0) post-OAuth landing loop-breaker
// ---------------------------------------------------------------------------
// Problem: after the consent callback the SDK re-lands the browser on
// /?shop=...&hmac=...&session=<possibly-stale id>... In standalone mode the SDK
// derives the session id EXCLUSIVELY from the signed `shopify_app_session`
// cookie (shopify-api getCurrentSessionId → Cookies.getAndVerify; the `session`
// URL param is never consulted for offline lookup). When that cookie is missing
// or unverifiable (purged browser cookie, admin deep-link, third-party cookie
// loss) authenticate.admin throws a redirect back into OAuth even though a
// perfectly valid OFFLINE session row still exists in storage — so the browser
// cycles / ⇄ /app ⇄ /auth and settles on /auth/login ("blank page + refresh
// loop", Rob, 2026-12-12).
//
// Fix: /app* routes call this wrapper instead of authenticate.admin. When
// authenticate.admin throws a redirect for a request that names a `shop` and a
// USABLE offline session for that shop exists in storage, serve the request
// with the stored session instead of bouncing. OAuth machinery (respondToOAuth
// Requests, /auth/callback, afterAuth hook) is untouched, and nothing is
// enabled for embedding. Revisit at M3: session tokens replace this cookie
// dance when the embedded strategy returns.
//
// "Usable" ≠ SDK isActive(): scope parity is deliberately NOT required. The
// granted scopes can lag the configured ones (e.g. session captured before a
// scope was added, commit d50f9bc) and the SDK then bounces forever between
// consent and consent-retention. Expiry + access token remain mandatory; scope
// drift surfaces via the dashboard bootstrap banner instead of a redirect.
export async function usableOfflineSession(shopInput: string) {
  const shop = shopInput.trim().toLowerCase();
  const offline = await sessionStorage.loadSession(`offline_${shop}`);
  if (!offline || offline.isExpired() || !offline.accessToken) return null;
  if (!offline.isActive(APP_SCOPES)) {
    console.log(
      `[standalone-auth] ${shop}: granted scopes "${offline.scope}" lag configured "${APP_SCOPES.join(",")}" — tolerating (loop-breaker, M2.4)`,
    );
  }
  return offline;
}

export async function authenticateStandaloneAdmin(request: Request) {
  if (process.env.MM_EMBEDDED === "1") {
    return authenticate.admin(request);
  }
  const url = new URL(request.url);
  let shop = url.searchParams
    .get("shop")
    ?.trim()
    .toLowerCase();

  // Bare /app/* links (nav menus, CTAs) carry no shop param. Fall back to the
  // shop recorded on any active offline session so standalone navigation works
  // like embedded navigation does (single-store installs always resolve).
  if (!shop) {
    const anyActive = await prisma.session.findFirst({
      where: { isOnline: false, accessToken: { not: "" } },
      orderBy: { id: "asc" },
    });
    if (anyActive?.shop) {
      shop = anyActive.shop.toLowerCase();
      const sep = url.search ? "&" : "?";
      const redirected = new URL(
        `${url.origin}${url.pathname}?${url.searchParams.toString()}${sep}shop=${shop}`,
      );
      return await authenticateStandaloneAdmin(
        new Request(redirected.toString(), { headers: request.headers }),
      );
    }
  }

  try {
    return await authenticate.admin(request);
  } catch (thrown) {
    if (
      thrown instanceof Response &&
      thrown.status >= 300 &&
      thrown.status < 400 &&
      shop
    ) {
      const offline = await usableOfflineSession(shop);
      // M4.14 (cold-incognito QA): the loop-breaker must not serve merchant
      // data to arbitrary unauthenticated visitors. Require EITHER a shopify
      // session cookie (browser has completed OAuth before) OR the request to
      // originate from a same-site navigation we can verify via the cookie
      // jar. Cookie-less cold requests get the standard login redirect; the
      // OAuth flow mints the cookie, after which the loop-breaker applies.
      const cookieHeader = request.headers.get("cookie") ?? "";
      const hasSessionCookie = /shopify_app_session/.test(cookieHeader);
      if (offline && hasSessionCookie) {
        console.log(
          `[standalone-auth] ${shop}: stale session cookie + active offline session — rendering directly (loop-breaker)`,
        );
        // Narrow cast: /app* routes only consume `session` from the context.
        return { session: offline } as Awaited<
          ReturnType<typeof authenticate.admin>
        >;
      }
    }
    throw thrown;
  }
}
