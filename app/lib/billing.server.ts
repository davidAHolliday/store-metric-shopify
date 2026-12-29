/**
 * Server IO for M3 billing + merchant-partitioned store scoping.
 *
 * Layers:
 *  - ./billing.ts  → pure state machine/capabilities/CSV (vitest-covered)
 *  - this module   → Prisma persistence + Shopify Admin GraphQL calls
 *
 * Source of truth for plan state is SHOPIFY: the app/subscriptions/update
 * webhook reduces events onto the local Subscription row, and every billing
 * page load re-syncs from currentAppInstallation (self-healing, webhook-order
 * agnostic). Gating ALWAYS reads the local row via effectivePlan().
 *
 * Secrets policy unchanged: tokens come from the session; the app secret is
 * only ever used by the framework's webhook HMAC verification, never here.
 */
import prisma from "../db.server";
import {
  EMPTY_FREE_SNAPSHOT,
  PLANS,
  billingEventFromWebhook,
  effectivePlan,
  orgIdFor,
  planOf,
  reduceBillingEvent,
  storeVisibleTo,
  userIdFromRemixSession,
  type BillingEvent,
  type PlanName,
  type SubscriptionSnapshot,
  type SubscriptionStatus,
} from "./billing";

const API_VERSION = "2026-10";
const GRAPHQL_ENDPOINT = (shop: string) =>
  `https://${shop}/admin/api/${API_VERSION}/graphql.json`;

/**
 * Test charges: Shopify puts UNPUBLISHED apps (this dev listing) into billing
 * test mode AUTOMATICALLY. We additionally stamp `test: true` unless
 * MM_BILLING_TEST=0 so dev-store QA never hits a real charge. Flip to 0 for
 * the AppStore-approved production listing.
 */
export function testChargesEnabled(): boolean {
  return process.env.MM_BILLING_TEST !== "0";
}

function appUrl(): string {
  return process.env.SHOPIFY_APP_URL || "http://localhost:6833";
}

// ---------------------------------------------------------------------------
// Raw Admin GraphQL (small helper; avoids SDK billing surface surprises)
// ---------------------------------------------------------------------------

export class BillingApiError extends Error {
  status?: number;
  constructor(msg: string, status?: number) {
    super(msg);
    this.status = status;
  }
}

export async function adminGraphql<T = Record<string, unknown>>(
  shop: string,
  accessToken: string,
  query: string,
  variables: Record<string, unknown> = {},
): Promise<T> {
  const res = await fetch(GRAPHQL_ENDPOINT(shop), {
    method: "POST",
    headers: {
      "X-Shopify-Access-Token": accessToken,
      "Content-Type": "application/json",
      Accept: "application/json",
      "User-Agent": "MultiStoreMetrics-MVP/1.0",
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!res.ok) {
    throw new BillingApiError(`admin graphql → ${res.status}: ${(await res.text()).slice(0, 200)}`, res.status);
  }
  const body = (await res.json()) as {
    data?: T;
    errors?: Array<{ message?: string }>;
  };
  if (body.errors?.length) {
    throw new BillingApiError(body.errors.map((e) => e.message ?? "").join("; ").slice(0, 300));
  }
  return body.data as T;
}

// ---------------------------------------------------------------------------
// Local subscription row (the thing gating reads)
// ---------------------------------------------------------------------------

export interface LocalSubscription extends SubscriptionSnapshot {
  confirmationUrl: string | null;
}

function rowToSnapshot(row: {
  plan: string;
  status: string;
  appSubscriptionId: string | null;
  trialEndsAt: Date | null;
  currentPeriodEnd: Date | null;
}): SubscriptionSnapshot {
  return {
    plan: planOf(row.plan),
    status: row.status as SubscriptionStatus,
    appSubscriptionId: row.appSubscriptionId,
    trialEndsAt: row.trialEndsAt?.toISOString() ?? null,
    currentPeriodEnd: row.currentPeriodEnd?.toISOString() ?? null,
  };
}

export async function getSubscriptionRow(shop: string) {
  return prisma.subscription.findUnique({ where: { shop } });
}

export async function getSubscription(shop: string): Promise<LocalSubscription | null> {
  const row = await getSubscriptionRow(shop);
  if (!row) return null;
  const snap = rowToSnapshot(row);
  return { ...snap, confirmationUrl: row.confirmationUrl };
}

/** Apply a (webhook- or API-derived) billing event and persist the result. */
export async function applyBillingEvent(shop: string, ev: BillingEvent): Promise<SubscriptionSnapshot> {
  const prevRow = await getSubscriptionRow(shop);
  const prev = prevRow ? rowToSnapshot(prevRow) : null;
  const next = reduceBillingEvent(prev, ev);

  if (!next) {
    // Jubilee trap (uninstall) or terminal wipe: forget the subscription row.
    await prisma.subscription.deleteMany({ where: { shop } });
    return EMPTY_FREE_SNAPSHOT;
  }

  await prisma.subscription.upsert({
    where: { shop },
    create: {
      shop,
      plan: next.plan,
      status: next.status,
      appSubscriptionId: next.appSubscriptionId,
      trialEndsAt: next.trialEndsAt ? new Date(next.trialEndsAt) : null,
      currentPeriodEnd: next.currentPeriodEnd ? new Date(next.currentPeriodEnd) : null,
      confirmationUrl: ev.type === "checkout_opened" ? ev.confirmationUrl ?? null : null,
    },
    update: {
      plan: next.plan,
      status: next.status,
      appSubscriptionId: next.appSubscriptionId,
      trialEndsAt: next.trialEndsAt ? new Date(next.trialEndsAt) : null,
      currentPeriodEnd: next.currentPeriodEnd ? new Date(next.currentPeriodEnd) : null,
      ...(ev.type === "checkout_opened" ? { confirmationUrl: ev.confirmationUrl ?? null } : {}),
    },
  });
  return next;
}

/** Effective entitlement NOW — the single function every gate should call. */
export async function effectivePlanForShop(shop: string, now = new Date()): Promise<PlanName> {
  const direct = await getSubscriptionRow(shop);
  if (direct) return effectivePlan(rowToSnapshot(direct), now.toISOString());

  // Fleet-shared entitlement (M3.4, from Rob's export QA): a satellite store
  // under the same merchant org rides the anchor store's subscription. First
  // find this shop's merchant org, then any org-mate holding a live sub.
  const store = await prisma.store.findFirst({ where: { shop } });
  if (store?.merchantOrgId) {
    const mates = await prisma.store.findMany({
      where: { merchantOrgId: store.merchantOrgId },
      select: { shop: true },
    });
    for (const mate of mates) {
      if (mate.shop === shop) continue;
      const sub = await getSubscriptionRow(mate.shop);
      if (sub) {
        const plan = effectivePlan(rowToSnapshot(sub), now.toISOString());
        if (plan !== "FREE") return plan;
      }
    }
  }
  return "FREE";
}

// ---------------------------------------------------------------------------
// Shopify billing operations (purchase / cancel / sync)
// ---------------------------------------------------------------------------

const SUB_CREATE_MUTATION = `
  mutation AppSubscriptionCreate(
    $name: String!
    $returnUrl: URL!
    $test: Boolean
    $trialDays: Int
    $price: Decimal!
  ) {
    appSubscriptionCreate(
      name: $name
      returnUrl: $returnUrl
      test: $test
      trialDays: $trialDays
      lineItems: [{
        plan: {
          appRecurringPricingDetails: {
            price: { amount: $price, currencyCode: USD }
            interval: EVERY_30_DAYS
          }
        }
      }]
    ) {
      confirmationUrl
      appSubscription { id name status test currentPeriodEnd }
      userErrors { field message }
    }
  }
`;

/**
 * DEPRECATED under Shopify App Pricing (M3.2): the Billing API mutations this
 * performs (appSubscriptionCreate) are rejected with "Cannot use Billing API
 * when on Shopify App Pricing". Kept ONLY as the documented Billing-API
 * fallback should the app ever leave App Pricing. Live plan changes are
 * link-outs to Shopify's hosted plan picker (hostedPlanPickerUrl in
 * ../lib/billing) followed by the webhook + re-sync machinery below.
 *
 * Start a plan change: returns the Shopify-hosted confirmationUrl the merchant
 * approves on. Until they approve, the CURRENT plan keeps governing the app
 * (status PENDING checkout row carries no entitlement change).
 */
export async function requestPlanChange(
  shop: string,
  accessToken: string,
  target: PlanName,
): Promise<{ confirmationUrl: string | null; ok: boolean; message: string | null }> {
  const planMeta = PLANS[target];
  const returnUrl = `${appUrl()}/app/billing?shop=${encodeURIComponent(shop)}&returned=1`;
  const data = await adminGraphql<{
    appSubscriptionCreate: {
      confirmationUrl: string | null;
      appSubscription: { id: string; name: string; status: string } | null;
      userErrors: Array<{ field: string[]; message: string }>;
    };
  }>(shop, accessToken, SUB_CREATE_MUTATION, {
    name: planMeta.label,
    returnUrl,
    test: testChargesEnabled(),
    trialDays: planMeta.trialDays > 0 ? planMeta.trialDays : null,
    price: planMeta.priceMonthly.toFixed(2),
  });

  const result = data.appSubscriptionCreate;
  if (!result) throw new BillingApiError("appSubscriptionCreate returned no payload");
  if (result.userErrors?.length) {
    const msg = result.userErrors.map((ue) => ue.message).join("; ");
    throw new BillingApiError(`plan change rejected: ${msg}`);
  }

  await applyBillingEvent(shop, {
    type: "checkout_opened",
    plan: target,
    appSubscriptionId: result.appSubscription?.id ?? null,
    at: new Date().toISOString(),
    confirmationUrl: result.confirmationUrl,
  });

  return {
    confirmationUrl: result.confirmationUrl,
    ok: true,
    message: result.confirmationUrl
      ? "Approval step ready — approve the charge on Shopify's page to activate."
      : "Checkout prepared.",
  };
}

const SUB_CANCEL_MUTATION = `
  mutation AppSubscriptionCancel($id: ID!, $prorate: Boolean) {
    appSubscriptionCancel(id: $id, prorate: $prorate) {
      appSubscription { id status currentPeriodEnd }
      userErrors { field message }
    }
  }
`;

/**
 * DEPRECATED under Shopify App Pricing (M3.2): cancelling happens when the
 * merchant selects the Free plan on Shopify's hosted plan picker (that
 * schedules the cancellation; the app/subscriptions/update webhook carries
 * the outcome). The Billing API appSubscriptionCancel used here is rejected
 * with "Cannot use Billing API when on Shopify App Pricing". Kept only as
 * the Billing-API fallback.
 *
 * Cancel the active subscription. Proration is FALSE — the merchant pays for
 * the cycle they started and KEEPS ACCESS until currentPeriodEnd (fair-grace,
 * spec quality gate "refund-before-period-end" / no surprise losses).
 */
export async function cancelActiveSubscription(
  shop: string,
  accessToken: string,
): Promise<{ ok: boolean; message: string; graceUntil: string | null }> {
  const row = await getSubscriptionRow(shop);
  let subId = row?.appSubscriptionId ?? null;

  // Belt-and-braces: resolve the live id from the API when unknown locally.
  if (!subId) {
    const active = await fetchActiveSubscriptions(shop, accessToken);
    subId = active[0]?.id ?? null;
  }
  if (!subId) {
    return { ok: false, message: "No active subscription to cancel — you are on the Free plan.", graceUntil: null };
  }

  const data = await adminGraphql<{
    appSubscriptionCancel: {
      appSubscription: { id: string; status: string; currentPeriodEnd: string | null } | null;
      userErrors: Array<{ field: string[]; message: string }>;
    };
  }>(shop, accessToken, SUB_CANCEL_MUTATION, { id: subId, prorate: false });

  const result = data.appSubscriptionCancel;
  if (!result) throw new BillingApiError("appSubscriptionCancel returned no payload");
  if (result.userErrors?.length) {
    throw new BillingApiError(`cancel rejected: ${result.userErrors.map((ue) => ue.message).join("; ")}`);
  }

  const periodEnd = result.appSubscription?.currentPeriodEnd ?? null;
  await applyBillingEvent(shop, {
    type: "subscription_cancelled",
    appSubscriptionId: subId,
    currentPeriodEnd: periodEnd,
    at: new Date().toISOString(),
  });
  return {
    ok: true,
    message: periodEnd
      ? `Cancelled. You keep full access until ${periodEnd.slice(0, 10)}, then the app returns to the Free plan (your data is never deleted).`
      : "Cancelled. Access continues to the end of the paid period, then the app returns to the Free plan.",
    graceUntil: periodEnd,
  };
}

const CURRENT_INSTALL_QUERY = `
  query CurrentInstall {
    currentAppInstallation {
      activeSubscriptions {
        id
        name
        status
        test
        trialDays
        currentPeriodEnd
      }
    }
  }
`;

interface RemoteSubscription {
  id: string;
  name: string;
  status: string;
  test: boolean;
  trialDays: number | null;
  currentPeriodEnd: string | null;
}

export async function fetchActiveSubscriptions(
  shop: string,
  accessToken: string,
): Promise<RemoteSubscription[]> {
  const data = await adminGraphql<{ currentAppInstallation: { activeSubscriptions: RemoteSubscription[] } }>(
    shop,
    accessToken,
    CURRENT_INSTALL_QUERY,
  );
  return data.currentAppInstallation?.activeSubscriptions ?? [];
}

/**
 * Self-healing sync: whatever the webhook stream has/hasn't delivered, align
 * the local row with Shopify's actual subscription state. Picks the strongest
 * running subscription (highest ranked plan among ACTIVE/TRIAL/Accepted-pending).
 */
export async function syncSubscriptionFromShopify(
  shop: string,
  accessToken: string,
): Promise<{ synced: boolean; plan: PlanName }> {
  console.log(`[sync] ${shop}: token ${accessToken.slice(0,14)}…, expires-check at call time (mirrored sessions rotate hourly)`);
  let remotes: RemoteSubscription[];
  try {
    remotes = await fetchActiveSubscriptions(shop, accessToken);
  } catch (err) {
    console.error(`[sync] ${shop}: fetchActiveSubscriptions FAILED:`, err instanceof Error ? err.message.slice(0, 180) : err);
    if (err instanceof BillingApiError && err.status && err.status >= 400 && err.status < 500) {
      throw err; // let caller trigger re-auth
    }
    return { synced: false, plan: await effectivePlanForShop(shop) };
  }
  const running = remotes.filter((r) =>
    ["ACTIVE", "ACCEPTED", "TRIAL"].includes(String(r.status ?? "").toUpperCase()),
  );

  if (running.length === 0) {
    // Shopify reports nothing running locally-known → if we hold an ACTIVE/TRIAL
    // row, Shopify says otherwise: defer to Shopify (safe direction: downgrade
    // never blocks a merchant from an upgrade they just paid for twice).
    const row = await getSubscriptionRow(shop);
    if (row && ["ACTIVE", "TRIAL", "FROZEN"].includes(row.status)) {
      await applyBillingEvent(shop, {
        type: "subscription_expired",
        at: new Date().toISOString(),
      });
      return { synced: true, plan: "FREE" };
    }
    return { synced: false, plan: await effectivePlanForShop(shop) };
  }

  const best = running
    .map((r) => ({ r, plan: planOf(r.name) }))
    .sort((a, b) => planRank(b.plan) - planRank(a.plan))[0];

  await applyBillingEvent(shop, {
    type: "subscription_accepted",
    plan: best.plan,
    appSubscriptionId: best.r.id,
    // Trial END dates arrive via the app/subscriptions/update webhook
    // (trial_ends_on); the API exposes only trialDays, so we don't guess one
    // here — the webhook row (already synced on approval) carries it.
    trialEndsAt: null,
    currentPeriodEnd: best.r.currentPeriodEnd,
    at: new Date().toISOString(),
  });
  return { synced: true, plan: await effectivePlanForShop(shop) };
}

function planRank(p: PlanName): number {
  return { FREE: 0, PRO: 1, SCALE: 2 }[p];
}

/**
 * Process an app/subscriptions/update REST webhook payload.
 * Returns the reduced snapshot (null when wiped) for logging/tests.
 */
export async function handleSubscriptionUpdateWebhook(
  shop: string,
  payload: Record<string, unknown>,
): Promise<SubscriptionSnapshot | null> {
  const ev = billingEventFromWebhook(payload);
  if (!ev) return null;
  return applyBillingEvent(shop, ev);
}

// ---------------------------------------------------------------------------
// Merchant-partitioned store scoping (DB half of ./billing.ts pure rules)
// ---------------------------------------------------------------------------

/**
 * Minimal identity surface: anything with a shop (real Remix sessions qualify;
 * their user id is extracted defensively via userIdFromRemixSession).
 */
export interface AdminSessionLike {
  shop: string;
}

export function orgIdForSession(session: AdminSessionLike): string {
  return orgIdFor({ shop: session.shop, userId: userIdFromRemixSession(session) });
}

/**
 * The ONLY sanctioned way to list connected stores: partition-scoped by the
 * session's merchant identity. Owner-store visibility always includes the
 * session's own shop (staff re-authorizations must never hide it).
 *
 * B1 FIX: the visibility predicate expects a defensive SessionIdentity whose
 * userId is extracted via userIdFromRemixSession (offline/online sessions
 * differ). Passing the raw session through relied on orgIdFor reading
 * `userId` directly, which misses onlineAccessInfo.associated_user_id and so
 * could disagree with orgIdForSession — the mismatch that let the same
 * merchant's stores disappear depending on which helper was used. Normalize
 * HERE so every caller scopes identically.
 */
export async function listScopedStores(session: AdminSessionLike) {
  const all = await prisma.store.findMany({ orderBy: { createdAt: "asc" } });
  const identity = {
    shop: session.shop,
    userId: userIdFromRemixSession(session),
  };
  return all.filter((s) => storeVisibleTo(s, identity));
}

/** Count stores the session may still connect under the current plan's cap. */
export async function countScopedStores(session: AdminSessionLike): Promise<number> {
  return (await listScopedStores(session)).length;
}


// ---------------------------------------------------------------------------
// Partner-API verified entitlement (App Pricing model, M3.11)
// ---------------------------------------------------------------------------

import { partnerActiveSubscription, partnerConfigured } from "./partner-entitlement.server";

/** Map a hosted-picker/partner plan name onto our tiers (decorated names OK). */
export function partnerPlanToTier(planName: string | null): PlanName | null {
  if (!planName) return null;
  const raw = planName.toUpperCase();
  for (const tier of ["SCALE", "PRO"] as PlanName[]) {
    if (raw.includes(tier)) return tier;
  }
  return "FREE";
}

/**
 * Return plan verified against the Partner API when configured; falls back to
 * Admin-API mirror logic otherwise (dev/QA before the partner token exists).
 */
export async function verifiedEntitlementForShop(shop: string, now = new Date()): Promise<PlanName> {
  if (partnerConfigured()) {
    try {
      const numericAppId =
        process.env.PARTNER_APP_ID_NUMERIC || "459163992065";
      const r = await partnerActiveSubscription(shop, numericAppId);
      if (r && r.status) {
        const ACTIVE_STATES = ["ACTIVE", "ACCEPTED", "TRIAL"];
        if (ACTIVE_STATES.includes(String(r.status).toUpperCase())) {
          const tier = partnerPlanToTier(r.planName);
          if (tier) return tier;
        }
      }
    } catch (err) {
      // Temporary lookup failure: keep the last verified mirror (per docs)
      console.warn("[partner-entitlement] lookup failed, using mirror:", err);
    }
  }
  return effectivePlanForShop(shop, now);
}
