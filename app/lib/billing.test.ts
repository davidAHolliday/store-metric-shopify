/**
 * M3 BILLING TESTS — plan capabilities, subscription state transitions
 * (upgrade/downgrade/cancel-with-grace/trial-expiry/refund-window), history
 * clamping, gates, webhook mapping, and CSV shape (spec §Billing + §gates).
 * ALL pure — no Prisma/network, mirroring the M2 aggregation test style.
 */
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  PLANS,
  SHOPIFY_APP_HANDLE,
  billingEventFromWebhook,
  clampHistoryWindow,
  csvCell,
  csvFilename,
  effectivePlan,
  gateConnectStore,
  gateCsvExport,
  gateTagFilter,
  hostedPlanPickerUrl,
  isAtLeast,
  planOf,
  proTrialStart,
  reduceBillingEvent,
  toCsv,
  EMPTY_FREE_SNAPSHOT,
  type SubscriptionSnapshot,
} from "./billing";

const NOW = "2026-12-12T10:00:00.000Z";
const DAY = 86400_000;

// ---------------------------------------------------------------------------
// M3.2 — Shopify App Pricing: hosted plan-picker linkage
// ---------------------------------------------------------------------------

describe("hostedPlanPickerUrl — Shopify App Pricing link-out (M3.2)", () => {
  it("builds the documented hosted plan-selection URL from the shop domain", () => {
    expect(SHOPIFY_APP_HANDLE).toBe("multistore-metrics-dev");
    expect(hostedPlanPickerUrl("research-engine.myshopify.com")).toBe(
      "https://admin.shopify.com/store/research-engine/charges/multistore-metrics-dev/pricing_plans",
    );
  });

  it("tolerates bare store handles, trailing slashes and stray whitespace", () => {
    expect(hostedPlanPickerUrl("bare-shop")).toBe(
      "https://admin.shopify.com/store/bare-shop/charges/multistore-metrics-dev/pricing_plans",
    );
    expect(hostedPlanPickerUrl("bare-shop.myshopify.com/")).toBe(
      "https://admin.shopify.com/store/bare-shop/charges/multistore-metrics-dev/pricing_plans",
    );
    expect(hostedPlanPickerUrl("  spaced-shop.myshopify.com ")).toBe(
      "https://admin.shopify.com/store/spaced-shop/charges/multistore-metrics-dev/pricing_plans",
    );
  });

  it("encodes hostile store handles so the URL stays single-segment", () => {
    expect(hostedPlanPickerUrl("evil/path")).not.toContain("store/evil/path");
    expect(hostedPlanPickerUrl("evil/path")).toContain("store/evil%2Fpath/charges");
  });

  it("the upgrade CTA is a HOSTED LINK-OUT — the billing route performs no Billing API mutation", () => {
    // Under App Pricing, appSubscriptionCreate/appSubscriptionCancel are
    // rejected ("Cannot use Billing API when on Shopify App Pricing"); the
    // route must send the merchant to Shopify's hosted plan page instead.
    const routeSrc = readFileSync(
      join(dirname(fileURLToPath(import.meta.url)), "../routes/app.billing.tsx"),
      "utf8",
    );
    expect(routeSrc).toContain("hostedPlanPickerUrl");
    expect(routeSrc).toContain("planPickerUrl");
    for (const forbidden of [
      "appSubscriptionCreate",
      "requestPlanChange",
      "cancelActiveSubscription",
      "request-plan",
      "cancel-subscription",
    ]) {
      expect(routeSrc).not.toContain(forbidden);
    }
    // And the picker URL itself never smuggles in an API endpoint.
    const url = hostedPlanPickerUrl("research-engine.myshopify.com");
    expect(url.startsWith("https://admin.shopify.com/")).toBe(true);
    expect(url).toMatch(/\/charges\/[\w.-]+\/pricing_plans$/);
  });
});

describe("plan capability matrix (spec §Tech requirements)", () => {
  it("Free: 1 store, 30-day history, no pro features", () => {
    expect(PLANS.FREE.caps).toEqual({
      maxStores: 1,
      historyDays: 30,
      tagFilters: false,
      csvExport: false,
      widgetWhitelabel: false,
      emailDigest: false,
    });
    expect(PLANS.FREE.priceMonthly).toBe(0);
  });

  it("Pro $9.99 with 14-day trial: 3 stores, unlimited history, tag filters, CSV", () => {
    expect(PLANS.PRO.priceMonthly).toBe(9.99);
    expect(PLANS.PRO.trialDays).toBe(14);
    expect(PLANS.PRO.caps.maxStores).toBe(3);
    expect(PLANS.PRO.caps.historyDays).toBeNull();
    expect(PLANS.PRO.caps.tagFilters).toBe(true);
    expect(PLANS.PRO.caps.csvExport).toBe(true);
  });

  it("Scale $19.99: 10 stores + whitelabel + email digest", () => {
    expect(PLANS.SCALE.priceMonthly).toBe(19.99);
    expect(PLANS.SCALE.caps.maxStores).toBe(10);
    expect(PLANS.SCALE.caps.widgetWhitelabel).toBe(true);
    expect(PLANS.SCALE.caps.emailDigest).toBe(true);
  });

  it("planOf is defensive (unknown/garbage → FREE)", () => {
    expect(planOf("PRO")).toBe("PRO");
    expect(planOf("Scale")).toBe("SCALE");
    expect(planOf("enterprise-gold")).toBe("FREE");
    expect(planOf(undefined)).toBe("FREE");
  });

  it("ranking powers monotonic gating", () => {
    expect(isAtLeast("FREE", "FREE")).toBe(true);
    expect(isAtLeast("PRO", "FREE")).toBe(true);
    expect(isAtLeast("FREE", "PRO")).toBe(false);
    expect(isAtLeast("SCALE", "PRO")).toBe(true);
  });
});

describe("effectivePlan — entitlement fairness rules", () => {
  it("no subscription → FREE", () => {
    expect(effectivePlan(null, NOW)).toBe("FREE");
  });

  it("TRIAL grants the paid tier inside the trial window and drops after", () => {
    const trial = proTrialStart(NOW); // ends 2026-12-26
    expect(effectivePlan(trial, "2026-12-25T23:59:59Z")).toBe("PRO");
    expect(effectivePlan(trial, "2026-12-27T00:00:01Z")).toBe("FREE");
  });

  it("ACTIVE grants the recorded plan", () => {
    expect(
      effectivePlan({ ...EMPTY_FREE_SNAPSHOT, plan: "SCALE", status: "ACTIVE" }, NOW),
    ).toBe("SCALE");
  });

  it("PENDING checkout keeps the CURRENT plan governing (never locks features out early)", () => {
    expect(
      effectivePlan({ ...EMPTY_FREE_SNAPSHOT, plan: "PRO", status: "PENDING" }, NOW),
    ).toBe("PRO");
  });

  it("CANCEL_PENDING holds entitlement until period end (refund-before-period-end gate)", () => {
    const snap: SubscriptionSnapshot = {
      plan: "PRO",
      status: "CANCEL_PENDING",
      appSubscriptionId: "gid://shopify/AppSubscription/1",
      trialEndsAt: null,
      currentPeriodEnd: "2026-12-20T00:00:00.000Z",
    };
    expect(effectivePlan(snap, "2026-12-19T23:59:59Z")).toBe("PRO");
    expect(effectivePlan(snap, "2026-12-20T00:00:01Z")).toBe("FREE");
  });

  it("terminal statuses are FREE; FROZEN holds grace", () => {
    for (const status of ["CANCELLED", "DECLINED", "EXPIRED"] as const) {
      expect(effectivePlan({ ...EMPTY_FREE_SNAPSHOT, plan: "PRO", status }, NOW)).toBe("FREE");
    }
    expect(effectivePlan({ ...EMPTY_FREE_SNAPSHOT, plan: "PRO", status: "FROZEN" }, NOW)).toBe("PRO");
  });
});

describe("reduceBillingEvent — the webhook-synced state machine", () => {
  it("upgrade: FREE → checkout → accepted ACTIVE(Pro)", () => {
    const pending = reduceBillingEvent(null, {
      type: "checkout_opened",
      plan: "PRO",
      appSubscriptionId: "gid://shopify/AppSubscription/9",
      at: NOW,
    });
    expect(pending?.status).toBe("PENDING");
    expect(pending?.plan).toBe("FREE"); // entitlement unchanged until approved
    expect(pending?.appSubscriptionId).toBe("gid://shopify/AppSubscription/9");

    const active = reduceBillingEvent(pending, {
      type: "subscription_accepted",
      plan: "Pro",
      appSubscriptionId: "gid://shopify/AppSubscription/9",
      at: NOW,
    });
    expect(active).toMatchObject({ plan: "PRO", status: "ACTIVE" });
  });

  it("Pro purchase with future trial end opens TRIAL status", () => {
    const trial = reduceBillingEvent(null, {
      type: "subscription_accepted",
      plan: "Pro",
      trialEndsAt: "2026-12-26T00:00:00.000Z",
      at: NOW,
    });
    expect(trial).toMatchObject({ plan: "PRO", status: "TRIAL", trialEndsAt: "2026-12-26T00:00:00.000Z" });
  });

  it("downgrade: SCALE → PRO accepted replaces plan; nothing clears the snapshot (data grace lives upstream)", () => {
    const scale: SubscriptionSnapshot = {
      plan: "SCALE", status: "ACTIVE", appSubscriptionId: "s1", trialEndsAt: null, currentPeriodEnd: null,
    };
    const down = reduceBillingEvent(scale, {
      type: "subscription_accepted",
      plan: "Pro",
      appSubscriptionId: "p2",
      at: NOW,
    });
    expect(down).toMatchObject({ plan: "PRO", status: "ACTIVE", appSubscriptionId: "p2" });
  });

  it("cancel → CANCEL_PENDING with period-end grace, then EXPIRED", () => {
    const active: SubscriptionSnapshot = {
      plan: "PRO", status: "ACTIVE", appSubscriptionId: "p1", trialEndsAt: null, currentPeriodEnd: null,
    };
    const cancelled = reduceBillingEvent(active, {
      type: "subscription_cancelled",
      currentPeriodEnd: "2026-12-31T00:00:00.000Z",
      at: NOW,
    });
    expect(cancelled?.status).toBe("CANCEL_PENDING");
    expect(cancelled?.plan).toBe("PRO");
    expect(effectivePlan(cancelled, "2026-12-30T00:00:00.000Z")).toBe("PRO");

    const expired = reduceBillingEvent(cancelled, { type: "subscription_expired", at: "2027-01-02T00:00:00Z" });
    expect(expired?.status).toBe("EXPIRED");
    expect(effectivePlan(expired, "2027-01-02T00:00:00Z")).toBe("FREE");
  });

  it("cancel without a known period end still grants the documented 30-day grace (never instant revocation)", () => {
    const cancelled = reduceBillingEvent(
      { plan: "SCALE", status: "ACTIVE", appSubscriptionId: "s", trialEndsAt: null, currentPeriodEnd: null },
      { type: "subscription_cancelled", at: NOW },
    );
    expect(cancelled?.status).toBe("CANCEL_PENDING");
    expect(new Date(cancelled!.currentPeriodEnd!).getTime() - new Date(NOW).getTime()).toBeCloseTo(30 * DAY, 0);
  });

  it("JUBILEE: unsubscribe erases the subscription snapshot entirely", () => {
    expect(
      reduceBillingEvent(
        { plan: "SCALE", status: "ACTIVE", appSubscriptionId: "s", trialEndsAt: null, currentPeriodEnd: null },
        { type: "unsubscribe", at: NOW },
      ),
    ).toBeNull();
    expect(reduceBillingEvent(null, { type: "unsubscribe", at: NOW })).toBeNull();
  });

  it("decline after a checkout drops entitlement", () => {
    const pending = reduceBillingEvent(null, { type: "checkout_opened", plan: "PRO", at: NOW });
    const declined = reduceBillingEvent(pending, { type: "subscription_declined", at: NOW });
    expect(declined?.status).toBe("DECLINED");
    expect(effectivePlan(declined, NOW)).toBe("FREE");
  });

  it("freeze holds the plan (payment-hiccup grace)", () => {
    const active: SubscriptionSnapshot = {
      plan: "PRO", status: "ACTIVE", appSubscriptionId: "p", trialEndsAt: null, currentPeriodEnd: null,
    };
    expect(reduceBillingEvent(active, { type: "subscription_frozen", at: NOW }))
      .toMatchObject({ plan: "PRO", status: "FROZEN" });
  });
});

describe("billingEventFromWebhook — REST payload mapping", () => {
  it("maps ACTIVE with trial end date", () => {
    const ev = billingEventFromWebhook({
      app_subscription: {
        id: 123,
        admin_graphql_api_id: "gid://shopify/AppSubscription/123",
        name: "Pro",
        status: "ACTIVE",
        trial_ends_on: "2026-12-20",
        updated_at: NOW,
      },
      updated_at: NOW,
    });
    expect(ev?.type).toBe("subscription_accepted");
    expect(ev?.plan).toBe("Pro");
    expect(ev?.appSubscriptionId).toBe("gid://shopify/AppSubscription/123");
  });

  it("maps CANCELLED to the fair-grace event", () => {
    const ev = billingEventFromWebhook({
      app_subscription: { admin_graphql_api_id: "gid://x", name: "Pro", status: "CANCELLED" },
    });
    expect(ev?.type).toBe("subscription_cancelled");
  });

  it("returns null for unrecognized shapes instead of guessing", () => {
    expect(billingEventFromWebhook({})).toBeNull();
    expect(billingEventFromWebhook({ app_subscription: { status: "WEIRD" } })).toBeNull();
  });
});

describe("plan gates", () => {
  it("store cap allows growth within plan and explains the ceiling honestly", () => {
    expect(gateConnectStore(0, "FREE").allowed).toBe(true);
    expect(gateConnectStore(1, "FREE").allowed).toBe(false);
    expect(gateConnectStore(1, "FREE").reason).toMatch(/1 connected store/);
    expect(gateConnectStore(3, "PRO").allowed).toBe(false);
    expect(gateConnectStore(9, "SCALE").allowed).toBe(true);
    expect(gateConnectStore(10, "SCALE").allowed).toBe(false);
    expect(gateConnectStore(10, "SCALE").reason).not.toMatch(/Upgrade/); // no dead-end upsell
  });

  it("tag filter + CSV gates deny Free with a data-preservation promise", () => {
    const tf = gateTagFilter("FREE");
    expect(tf.allowed).toBe(false);
    expect(tf.reason).toMatch(/upgrade to Pro or Scale/);
    expect(gateTagFilter("PRO").allowed).toBe(true);

    const csv = gateCsvExport("FREE");
    expect(csv.allowed).toBe(false);
    expect(csv.reason).toMatch(/Free keeps collecting data/);
    expect(gateCsvExport("SCALE").allowed).toBe(true);
  });
});

describe("Free-plan history clamp", () => {
  it("clamps older start dates to the 30-day window and says so", () => {
    const r = clampHistoryWindow("2026-10-01T00:00:00.000Z", "2026-12-12T23:59:59Z", "FREE", NOW);
    expect(r.clamped).toBe(true);
    expect(new Date(r.start).getTime()).toBe(new Date(NOW).getTime() - 30 * DAY);
  });

  it("leaves in-range windows untouched", () => {
    const r = clampHistoryWindow("2026-11-25T00:00:00.000Z", "2026-12-12T23:59:59Z", "FREE", NOW);
    expect(r.clamped).toBe(false);
    expect(r.start).toBe("2026-11-25T00:00:00.000Z");
  });

  it("paid plans are never clamped", () => {
    const r = clampHistoryWindow("2025-01-01T00:00:00Z", "2026-12-12T23:59:59Z", "PRO", NOW);
    expect(r.clamped).toBe(false);
  });
});

describe("CSV shape (RFC 4180 + injection guard)", () => {
  const cols = [
    { key: "a", label: "order id" },
    { key: "b", label: "note" },
    { key: "c", label: "amount" },
  ];

  it("emits a CRLF header and rows, money rounded to 2 decimals", () => {
    const csv = toCsv(cols, [
      { a: "555001", b: "ok", c: 12.5 },
      { a: "555002", b: "ok", c: 130 },
    ]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe("order id,note,amount");
    expect(lines[1]).toBe("555001,ok,12.50");
    expect(lines[2]).toBe("555002,ok,130");
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("quotes fields containing commas, quotes and newlines", () => {
    expect(csvCell('say "hi", ok')).toBe('"say ""hi"", ok"');
    expect(csvCell("line1\nline2")).toBe('"line1\nline2"');
    const csv = toCsv(cols, [{ a: "x,y", b: "z", c: 1 }]);
    expect(csv.split("\r\n")[1]).toBe('"x,y",z,1');
  });

  it("renders null/undefined as empty cells", () => {
    expect(csvCell(null)).toBe("");
    expect(csvCell(undefined)).toBe("");
  });

  it("neutralises spreadsheet formula injection (=,+,-,@ prefixes)", () => {
    expect(csvCell("=SUM(A1)")).toBe("'=SUM(A1)");
    expect(csvCell("+cmd")).toBe("'+cmd");
    expect(csvCell(-2.5)).toBe("'-2.50");
    expect(csvCell("@import")).toBe("'@import");
  });

  it("filename embeds a YYYYMMDD stamp", () => {
    expect(csvFilename("multistore-orders", "2026-12-12T10:00:00Z")).toBe("multistore-orders-20261212.csv");
  });
});
