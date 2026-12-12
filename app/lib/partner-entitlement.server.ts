/**
 * Partner API entitlement verification (Shopify App Pricing model).
 *
 * WHY: under App Pricing, plan changes flow through Shopify's managed picker.
 * The authoritative "what does THIS shop have access to RIGHT NOW" answer comes
 * from the Partner GraphQL API: activeSubscription(appId, shopId). Rob's QA
 * (2026-12-12) proved Admin-API reconciliation misses scheduled downgrades and
 * relies on webhook ordering; this verifier is the production-grade check.
 *
 * Requires PARTNER_ACCESS_TOKEN with "Manage apps" scope (owner creates it in
 * the dev dashboard: Settings → App CLI automation token). Falls back to the
 * Admin-API mirror when the token is absent, so dev/QA never hard-blocks.
 */

import { readFileSync } from "node:fs";

const ENV_CACHE: Record<string, string> = {};

function envLoaded(): Record<string, string> {
  if (Object.keys(ENV_CACHE).length) return ENV_CACHE;
  try {
    for (const line of readFileSync(".env", "utf8").split("\n")) {
      const t = line.trim();
      if (t && !t.startsWith("#") && t.includes("=")) {
        const [k, ...rest] = t.split("=");
        ENV_CACHE[k.trim()] = rest.join("=").trim().replace(/^"|"$/g, "");
      }
    }
  } catch {
    /* .env optional */
  }
  return ENV_CACHE;
}

export function partnerConfigured(): boolean {
  const e = envLoaded();
  return Boolean(
    process.env.PARTNER_ACCESS_TOKEN ||
      e.PARTNER_ACCESS_TOKEN,
  );
}

const PARTNER_GRAPHQL_ENDPOINT =
  "https://partners.shopify.com/api/graphql";

interface AppPricingQueryResult {
  data?: {
    app?: {
      subscribers?: {
        pageInfo?: { hasNextPage?: boolean; endCursor?: string };
        edges?: {
          node?: {
            shop?: { domain?: string };
            status?: string;
            test?: boolean;
            currentPeriodEnd?: string;
            plan?: { name?: string };
          };
        }[];
      } | null;
    } | null;
  };
  errors?: { message?: string }[];
}

/**
 * Query the Partner API for the shop's active subscription under our app.
 * @param shopDomain myshopify domain of the shop
 * @param appIdNumeric numeric app id from the Partner dashboard (459163992065)
 */
export async function partnerActiveSubscription(
  shopDomain: string,
  appIdNumeric: string,
): Promise<{ planName: string | null; status: string | null; test: boolean | null } | null> {
  const e = envLoaded();
  const token =
    process.env.PARTNER_ACCESS_TOKEN || e.PARTNER_ACCESS_TOKEN || "";
  if (!token) return null;

  const ORG = process.env.PARTNER_ORG_ID || e.PARTNER_ORG_ID || "";
  if (!ORG) return null;
  const NUMERIC_APP_ID =
    process.env.PARTNER_APP_ID_NUMERIC || e.PARTNER_APP_ID_NUMERIC || "";
  if (!NUMERIC_APP_ID) return null;

  // The shop's numeric id is required by activeSubscription(shopId). Partner
  // API exposes shops under the org; we resolve via the app's subscribers
  // connection filtered by domain instead — documented and stable.
  const query = `
    query appSubscriptions($appId: ID!, $after: String) {
      app(id: $appId) {
        id
        subscribers(first: 100, after: $after) {
 pageInfo { hasNextPage endCursor }
          edges { node { shop { domain } status test currentPeriodEnd
                          plan { name } } }
        }
      }
    }`;

  const res = await fetch(PARTNER_GRAPHQL_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      // Partner API auth: org-scoped access token
      Authorization: `Token token=${token},org_id=${ORG}`,
    },
    body: JSON.stringify({
      query,
      variables: { appId: `gid://partners/App/${appIdNumeric}` },
    }),
  });

  if (!res.ok) {
    throw new Error(`Partner API ${res.status}: ${(await res.text()).slice(0, 180)}`);
  }
  const j = (await res.json()) as AppPricingQueryResult;
  if (j.errors?.length) {
    throw new Error(`Partner API errors: ${j.errors.map((x) => x.message).join("; ").slice(0, 180)}`);
  }

  const edges = j.data?.app?.subscribers?.edges ?? [];
  const want = shopDomain.trim().toLowerCase();
  for (const edge of edges) {
    const node = edge.node as unknown as {
      shop: { domain: string };
      status: string;
      test: boolean;
      currentPeriodEnd?: string;
      plan?: { name?: string };
    };
    if ((node.shop?.domain ?? "").toLowerCase() === want) {
      return {
        planName: node.plan?.name ?? null,
        status: node.status ?? null,
        test: node.test ?? null,
      };
    }
  }
  // No subscriber row for this domain
  return { planName: null, status: "NONE", test: null };
}
