import type {
  ActionFunctionArgs,
  HeadersFunction,
  LoaderFunctionArgs,
} from "@remix-run/node";
import { json, redirect } from "@remix-run/node";
import { useFetcher, useLoaderData, useNavigation, useRouteError } from "@remix-run/react";
// App Bridge re-auth helper: vendor the exact mechanism shopify-app-remix uses
// internally (it isn't exported from the package root).
const REAUTH_URL_HEADER = "X-Shopify-API-Request-Failure-Reauthorize-Url";
function throwAppBridgeReauth(redirectUri: string): never {
  throw new Response(undefined, {
    status: 401,
    statusText: "Unauthorized",
    headers: new Headers({ [REAUTH_URL_HEADER]: redirectUri }),
  });
}
import {
  Banner,
  Button,
  Card,
  EmptyState,
  InlineStack,
  Layout,
  Link as PolarisLink,
  Page,
  TextField,
  Text,
} from "@shopify/polaris";
import { useState } from "react";
import { TitleBar } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { authenticateStandaloneAdmin, sessionStorage } from "../shopify.server";
import prisma from "../db.server";
import {
  backfillStore,
  ensureWebhooks,
  reconcileIfStale,
  reconcileStore,
  RestError,
} from "../lib/ingest.server";
import {
  clampHistoryWindow,
  gateConnectStore,
  gateTagFilter,
  PLANS,
} from "../lib/billing";
import {
  countScopedStores,
  effectivePlanForShop,
  syncSubscriptionFromShopify,
  listScopedStores,
  orgIdForSession,
} from "../lib/billing.server";
import {
  dailyBreakdown,
  summarize,
  type FactLike,
  type RefundLike,
} from "../lib/aggregation";
import { parseStoredTags } from "../lib/ingest.server";
import { loadViewSetting, saveViewSetting, sanitizeViewPayload, type ViewPayload } from "../lib/settings.server";
import {
  DailyTable,
  DriftNotice,
  EmptyRangeNotice,
  SummaryCards,
  SyncStatus,
  ViewControls,
  CsvDownloadButtons,
  type StoreView,
} from "../components/dashboard-ui";
import { RevenueChart } from "../components/revenue-chart";
import { BillingApiError } from "../lib/billing.server";

const VIEW_NAME = "dashboard";
const MYSHOP_RE = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

// M4.5 PERF: webhook-registration verification used to run on EVERY dashboard
// load (REST GET webhooks.json + create-if-missing ≈ 4+ Admin API roundtrips,
// dominating loader latency). Registration status rarely changes between
// loads, so verify at most once per process per WEBHOOK_CHECK_INTERVAL; the
// timestamp is cleared on error so the next load retries, and a fresh process
// always verifies once (covers deploys/reboots where appUrl may have moved).
const webhookCheckedAt = new Map<string, number>();
const WEBHOOK_CHECK_INTERVAL = 20 * 60_000;

// ---------------------------------------------------------------------------
// loader
// ---------------------------------------------------------------------------

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const shop = session.shop;

  // ---- M3 plan state (local row; webhook/self-heal synced) ------------------
  // M3.9: if the mirror is missing or stale (>10 min), self-heal from Shopify
  // right here — plan changes made via the hosted picker (or on ANOTHER store's
  // billing page) become visible on dashboard arrival, no pilgrimage required.
  // Webhook remains the fast path; this is the opportunistic backstop.
  try {
    const urlObj = new URL(request.url);
    const returnedFromApproval = urlObj.searchParams.get("returned") === "1";
    const row = await prisma.subscription.findUnique({ where: { shop } });
    const stale = !row || Date.now() - row.updatedAt.getTime() > 10 * 60_000;
    // M3.10: approval returns reconcile IMMEDIATELY (bypass freshness gate) —
    // the hosted picker just changed server truth; a fresh local row may still
    // read "FREE" for 10 minutes otherwise (observed by Rob 2026-12-12).
    // M4.13 (Rob QA 2026-12-15): freshness gate is NOT enough — a mirror row
    // touched BEFORE the merchant approved (e.g. a sync 5 min prior) stays
    // "fresh" while wrong, so the dashboard renders a stale plan indefinitely
    // until the billing page forces a sync. Reproduced in QA: forced FREE row
    // + dashboard load kept FREE. Cure: sync on EVERY dashboard load (single
    // cheap GraphQL call; webhook remains the fast path, this is correctness).
    if (session.accessToken) {
      try {
        const r = await syncSubscriptionFromShopify(shop, session.accessToken);
        console.log(`[billing-sync] ${shop}: synced=${r.synced} plan=${r.plan}`);
      } catch (e) {
        console.error(`[billing-sync] ${shop} FAILED:`, e instanceof Error ? e.message.slice(0, 200) : e);
        // M4.19b: stale offline token → force one silent OAuth round-trip so
        // the next load syncs with a live token (fixes plan-stuck-on-Free
        // after reinstall under expiringOfflineAccessTokens).
        if (e instanceof BillingApiError && e.status && e.status >= 400 && e.status < 500) {
          // M4.24: embedded context — a plain 302 navigates the iframe to
          // accounts.shopify.com, which refuses framing ("refused to connect").
          // 401 + X-Shopify-API-Request-Failure-Reauthorize-Url makes App Bridge
          // perform the re-auth on the TOP document (shopify-app-remix's own
          // redirectWithAppBridgeHeaders mechanism, vendored).
          throwAppBridgeReauth(`/auth?shop=${encodeURIComponent(shop)}`);
        }
      }
    }
  } catch (e) {
    // billing sync failure must never block the dashboard — EXCEPT the
    // M4.19b re-auth redirect, which must propagate (it's the cure).
    if (e instanceof Response) throw e;
    console.error('[billing-sync] outer:', e instanceof Error ? e.message.slice(0, 160) : e);
  }
  const plan = await effectivePlanForShop(shop);
  const caps = PLANS[plan].caps;

  // M3.13: clear the "(pending install)" placeholder — reaching this loader
  // PROVES the store completed OAuth (badge was stale when connect happened
  // from another store's context; putaway case, Rob 2026-12-12).
  try {
    await prisma.store.updateMany({
      where: { shop, displayName: "(pending install)" },
      data: { displayName: shop.replace(/\.myshopify\.com$/, "") },
    });
  } catch { /* cosmetic only */ }

  // Bootstrap the CURRENT shop (covers stores installed before M2 shipped):
  // register webhooks at today's app URL, backfill facts when empty, and run a
  // lazy "nightly" reconciliation when stale. Failure degrades to a designed
  // banner — never a crashed route. New rows join THIS session's partition.
  const bootstrapErrors: string[] = [];
  if (session.accessToken) {
    try {
      const lastCheck = webhookCheckedAt.get(shop) ?? 0;
      if (Date.now() - lastCheck >= WEBHOOK_CHECK_INTERVAL) {
        webhookCheckedAt.set(shop, Date.now()); // reserve slot first: parallel loads must not herd
        await ensureWebhooks(shop, session.accessToken, appUrl());
      }
    } catch (err) {
      webhookCheckedAt.delete(shop); // failed check retries on the NEXT load
      bootstrapErrors.push(friendly(err, await freshWebhookReceipts()));
    }
    try {
      const mine = await prisma.store.findUnique({ where: { shop } });
      if (!mine) {
        await backfillStore(shop, session.accessToken, { merchantOrgId: orgOf(session) });
      } else {
        const factCount = await prisma.orderFact.count({ where: { storeId: mine.id } });
        if (factCount === 0) await backfillStore(shop, session.accessToken, { merchantOrgId: orgOf(session) });
        else await reconcileIfStale(shop, session.accessToken);
      }
    } catch (err) {
      bootstrapErrors.push(friendly(err, await freshWebhookReceipts()));
    }
  } else {
    bootstrapErrors.push(
      "This store’s access token needs refreshing — reopen the app from your admin’s Home to restore sync.",
    );
  }

  // M4 PARTITION: only this merchant-org's stores (plus the viewing shop
  // itself) are ever read. Two merchants never see each other's rows.
  const [stores, viewRaw] = await Promise.all([
    listScopedStores(session),
    loadViewSetting(shop, VIEW_NAME),
  ]);

  // Plan-aware view resolution:
  //  - Free history clamp: older-than-N-days data is HIDDEN with an honest
  //    notice (never deleted — upgrading reveals it again untouched).
  //  - Tag filters are Pro: on Free they pause (config preserved) and we tell
  //    the merchant exactly that.
  const windowClamp = clampHistoryWindow(viewRaw.start, viewRaw.end, plan, new Date().toISOString());
  const tagGate = gateTagFilter(plan);
  const view: ViewPayload = tagGate.allowed
    ? { ...viewRaw, start: windowClamp.start, end: windowClamp.end }
    : { ...viewRaw, start: windowClamp.start, end: windowClamp.end, tagsInclude: [], tagsExclude: [] };

  // M4.5 PERF: per-store rows now fetch ONLY the view window (placedAt is
  // indexed [storeId, placedAt]) with slim column selects, and all stores
  // query in PARALLEL. Results are identical to the previous full-table
  // scan + JS filter: summarize()/dailyBreakdown() apply the same
  // [start,end) window and tag filter internally, so rows outside the
  // window were discarded downstream anyway.
  const storeViews: StoreView[] = [];
  let computeError: string | null = null;
  try {
    storeViews.push(...(await Promise.all(
      stores.map(async (store) => {
      const [factRows, refundRows] = await Promise.all([
        prisma.orderFact.findMany({
          where: { storeId: store.id, placedAt: { gte: view.start, lt: view.end } },
          select: {
            shopifyOrderId: true,
            placedAt: true,
            grossRevenue: true,
            refundedAmount: true,
            units: true,
            currency: true,
            tags: true,
            cancelled: true,
          },
        }),
        prisma.refundFact.findMany({
          where: { storeId: store.id },
          select: { shopifyOrderId: true, refundId: true, amount: true },
        }),
      ]);
      const facts = factRows.map<FactLike>((r) => ({
        shopifyOrderId: r.shopifyOrderId,
        placedAt: r.placedAt,
        grossRevenue: r.grossRevenue,
        refundedAmount: r.refundedAmount,
        units: r.units,
        currency: r.currency,
        tags: parseStoredTags(r.tags),
        cancelled: r.cancelled,
      }));
      const refunds = refundRows.map<RefundLike>((r) => ({
        shopifyOrderId: r.shopifyOrderId,
        refundId: r.refundId,
        amount: r.amount,
      }));
      const tagFilter = { include: view.tagsInclude, exclude: view.tagsExclude };
      return {
        id: store.id,
        shop: store.shop,
        summary: summarize(facts, refunds, tagFilter, view.start, view.end),
        daily: dailyBreakdown(facts, refunds, tagFilter, view.start, view.end),
        lastSyncedAt: store.lastSyncedAt?.toISOString() ?? null,
        lastReconciledAt: store.lastReconciledAt?.toISOString() ?? null,
        driftFlag: store.driftFlag,
        driftDetail: store.driftDetail,
      } satisfies StoreView;
      }),
    )));
  } catch (err) {
    computeError = friendly(err, await freshWebhookReceipts());
  }

  // Consolidated = elementwise sum of per-store summaries (already filtered).
  let consolidated: ReturnType<typeof consolidate> | null = null;
  if (storeViews.length > 0) consolidated = consolidate(storeViews);

  return json({
    shop,
    view,
    storeViews,
    consolidated,
    bootstrapErrors,
    computeError,
    planInfo: {
      plan,
      planLabel: PLANS[plan].label,
      maxStores: caps.maxStores,
      connectedStores: stores.length,
      historyClamped: windowClamp.clamped,
      historyDays: caps.historyDays,
      tagLocked: !tagGate.allowed,
      tagLockReason: tagGate.reason,
    },
  });
};

function appUrl(): string {
  return process.env.SHOPIFY_APP_URL || "http://localhost:6833";
}

/** Session → merchant-org partition key (delegates to the shared resolver). */
const orgOf = orgIdForSession;


async function freshWebhookReceipts(): Promise<boolean> {
  try {
    return (await prisma.webhookReceipt.count({
      where: { receivedAt: { gte: new Date(Date.now() - 60 * 60_000) } },
    })) > 0;
  } catch {
    return false;
  }
}

function friendly(err: unknown, anyFreshReceipt = false): string {
  if (err instanceof RestError && err.status === 401) {
    // M3.15: token expiry is EXPECTED under expiringOfflineAccessTokens — every
    // store rotates ~hourly and only the visited store refreshes. If facts are
    // fresh (webhooks still flowing), this is informational, not an error.
    // (freshness computed by caller — helper stays sync for action-path reuse)
    return anyFreshReceipt
      ? "Sync paused for this store — its access token rotated. Live data still updates via webhooks. Open the app from that store’s admin once to enable full history re-sync."
      : "An access token expired during sync. Open the app from that store’s admin once, then press Recalculate.";
  }
  return err instanceof Error
    ? `Sync trouble: ${err.message.slice(0, 180)}`
    : "Unexpected sync trouble.";
}

function consolidate(storeViews: StoreView[]) {
  const acc = { orders: 0, units: 0, gross_revenue: 0, net_revenue: 0 };
  const byCurrency: Record<string, number> = {};
  const grossByCurrency: Record<string, number> = {};
  // M4.16: merged daily series for the consolidated revenue chart. Multi-
  // currency doctrine: rows carry each day's NATIVE mixed total summed across
  // stores — the chart's currency label follows the dominant currency (same
  // convention as SummaryCards hint). Never converted, only grouped.
  const dailyByDay = new Map<string, { orders: number; units: number; netRevenue: number }>();
  for (const sv of storeViews) {
    for (const d of sv.daily) {
      const row = dailyByDay.get(d.day) ?? { orders: 0, units: 0, netRevenue: 0 };
      row.orders += d.orders;
      row.units += d.units;
      row.netRevenue = +(row.netRevenue + d.netRevenue).toFixed(2);
      dailyByDay.set(d.day, row);
    }
  }
  const dailyMerged = [...dailyByDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, r]) => ({ day, ...r }));
  for (const sv of storeViews) {
    acc.orders += sv.summary.orders;
    acc.units += sv.summary.units;
    acc.gross_revenue = +(acc.gross_revenue + sv.summary.gross_revenue).toFixed(2);
    for (const [cur, amt] of Object.entries(sv.summary.grossRevenueByCurrency ?? {})) {
      grossByCurrency[cur] = +((grossByCurrency[cur] ?? 0) + amt).toFixed(2);
    }
    acc.net_revenue = +(acc.net_revenue + sv.summary.net_revenue).toFixed(2);
    for (const [cur, amt] of Object.entries(sv.summary.netRevenueByCurrency)) {
      byCurrency[cur] = +((byCurrency[cur] ?? 0) + amt).toFixed(2);
    }
  }
  return { ...acc, netRevenueByCurrency: byCurrency, grossRevenueByCurrency: grossByCurrency, dailyMerged };
}

// ---------------------------------------------------------------------------
// actions — intents: save-settings | recalc-store | connect-store
// ---------------------------------------------------------------------------

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  if (intent === "save-settings") {
    let parsed: unknown = {};
    try {
      parsed = JSON.parse(String(form.get("payload") ?? "{}"));
    } catch {
      return json({ ok: false, message: "Those settings looked malformed — try applying again." });
    }
    await saveViewSetting(session.shop, VIEW_NAME, sanitizeViewPayload(parsed));
    return json({ ok: true });
  }

  if (intent === "recalc-store") {
    const storeId = Number(form.get("storeId"));
    const store = Number.isInteger(storeId)
      ? await prisma.store.findUnique({ where: { id: storeId } })
      : null;
    if (!store) return json({ ok: false, message: "That store is no longer connected." });

    let token: string | null =
      store.shop === session.shop ? (session.accessToken ?? null) : null;
    if (!token) {
      const sessions = await sessionStorage.findSessionsByShop(store.shop);
      const offline = sessions
        .filter((s) => !s.isOnline && s.accessToken)
        .sort((a, b) => (b.expires?.getTime() ?? 0) - (a.expires?.getTime() ?? 0))[0];
      token = offline?.accessToken ?? null;
    }
    if (!token) {
      return json({
        ok: false,
        message: `No stored access for ${store.shop}. Open the app once from that store’s admin to reconnect, then try again.`,
      });
    }
    try {
      const result = await reconcileStore(store.shop, token, { forceFull: true });
      return json({
        ok: true,
        message: `${store.shop}: ${result.ordersRefreshed} order(s) rechecked. ${result.driftDetail}.`,
      });
    } catch (err) {
      return json({ ok: false, message: `${store.shop}: ${friendly(err, await freshWebhookReceipts())}` });
    }
  }

  if (intent === "connect-store") {
    const domain = String(form.get("shop") ?? "").trim().toLowerCase();
    if (!MYSHOP_RE.test(domain)) {
      return json({
        ok: false,
        message: "Enter the store’s *.myshopify.com address, e.g. your-store.myshopify.com.",
      });
    }

    // M3 plan gate: cap enforced on NEW connections only — existing stores and
    // their data stay untouched even after a downgrade (fair grace).
    const connected = await countScopedStores(session);
    const gate = gateConnectStore(connected, await effectivePlanForShop(session.shop));
    if (!gate.allowed) {
      return json({ ok: false, message: gate.reason });
    }

    // Reserve the row INSIDE this merchant's partition so the dashboard lists
    // it (pending) before install lands.
    await prisma.store.upsert({
      where: { shop: domain },
      create: { shop: domain, displayName: "(pending install)", merchantOrgId: orgOf(session) },
      update: {},
    });
    const slug = encodeURIComponent(domain.replace(/\.myshopify\.com$/, ""));
    const installUrl = `https://admin.shopify.com/store/${slug}/oauth/install?client_id=${
      process.env.SHOPIFY_MM_CLIENT_ID ?? ""
    }`;
    return json({ ok: true, installUrl, shop: domain });
  }

  return json({ ok: false, message: "Unknown action." });
};

// ---------------------------------------------------------------------------
// UI
// ---------------------------------------------------------------------------

interface ConnectResult {
  ok: boolean;
  message?: string;
  installUrl?: string;
  shop?: string;
}

export default function Dashboard() {
  const { shop, view, storeViews, consolidated, bootstrapErrors, computeError, planInfo } =
    useLoaderData<typeof loader>();
  const navigation = useNavigation();
  const settingsFetcher = useFetcher<{ ok: boolean }>();
  const recalcFetcher = useFetcher<{ ok: boolean; message?: string }>();
  const connectFetcher = useFetcher<ConnectResult>();
  const [connectShop, setConnectShop] = useState("");

  const recalcBusy = recalcFetcher.state !== "idle";
  const recalcingId = Number(recalcFetcher.formData?.get("storeId") ?? -1);
  const settingsBusy = settingsFetcher.state !== "idle" || navigation.state !== "idle";
  const connecting = connectFetcher.state !== "idle";

  function onSaveView(payload: ViewPayload) {
    settingsFetcher.submit(
      { intent: "save-settings", payload: JSON.stringify(payload) },
      { method: "post" },
    );
  }

  function onRecalc(storeId: number) {
    recalcFetcher.submit({ intent: "recalc-store", storeId: String(storeId) }, { method: "post" });
  }

  const primaryCurrency =
    Object.entries(consolidated?.netRevenueByCurrency ?? {}).sort((a, b) => b[1] - a[1])[0]?.[0] ??
    "USD";

  return (
    <Page>
      <TitleBar title="MultiStore Metrics" />
      <Layout>
        {bootstrapErrors.map((msg, i) => (
          <Layout.Section key={`boot-${i}`}>
            <Banner tone="warning" title="Part of the sync could not finish just now">
              <p>{msg}</p>
              <p>Numbers below reflect the last successfully synchronized data.</p>
            </Banner>
          </Layout.Section>
        ))}
        {computeError ? (
          <Layout.Section>
            <Banner tone="critical" title="Couldn’t compute your metrics">
              <p>{computeError}</p>
              <p>Press Recalculate on a card, or reload in a minute.</p>
            </Banner>
          </Layout.Section>
        ) : null}

        {planInfo ? (
          <Layout.Section>
            <Card padding="300">
              <InlineStack align="space-between" blockAlign="center" wrap>
                <Text as="p" variant="bodySm">
                  {`${planInfo.planLabel} plan · ${storeViews.length}/${planInfo.maxStores} connected stores`}
                </Text>
                <InlineStack gap="200">
                  {(planInfo.historyClamped || planInfo.tagLocked || planInfo.plan === "FREE") && (
                    <PolarisLink url={`/app/billing?shop=${shop}`}>See Pro features</PolarisLink>
                  )}
                  <PolarisLink url={`/app/billing?shop=${shop}`}>Plan &amp; billing</PolarisLink>
                </InlineStack>
              </InlineStack>
              <div style={{ marginTop: "8px" }}>
                <InlineStack gap="300" wrap>
                  {planInfo.historyClamped ? (
                    <Text as="span" variant="bodySm" tone="subdued">
                      {`Showing the last ${planInfo.historyDays} days on Free — older history is preserved and reappears instantly on Pro.`}
                    </Text>
                  ) : null}
                  {planInfo.tagLocked ? (
                    <Text as="span" variant="bodySm" tone="subdued">
                      {planInfo.tagLockReason}
                    </Text>
                  ) : null}
                </InlineStack>
              </div>
            </Card>
          </Layout.Section>
        ) : null}

        {storeViews.length === 0 ? (
          <Layout.Section>
            <Card>
              <EmptyState
                heading="Connect your first store"
                image="/emptystate-orders.svg"
                action={{ content: "Manage connected stores", url: "/app/stores" }}
              >
                <p>
                  Once a store is connected, orders stream in over webhooks and totals appear here
                  — accumulated, never reset, always reconcilable against Shopify.
                </p>
              </EmptyState>
            </Card>
          </Layout.Section>
        ) : (
          <>
            <Layout.Section>
              <ViewControls initial={view} saving={settingsBusy} onSave={onSaveView} />
            </Layout.Section>

            <Layout.Section>
              <Card>
                <InlineStack align="space-between" blockAlign="center" wrap>
                  <Text as="h2" variant="headingLg">
                    All stores consolidated
                  </Text>
                  <PolarisLink url={`/app/stores?shop=${shop}`}>{`Manage stores (${storeViews.length})`}</PolarisLink>
                </InlineStack>
                <div style={{ marginTop: "12px" }}>
                  {consolidated && consolidated.orders === 0 && consolidated.units === 0 ? (
                    <EmptyRangeNotice />
                  ) : consolidated ? (
                    <>
                      <SummaryCards summary={consolidated} primaryCurrency={primaryCurrency} />
                      {consolidated.dailyMerged && consolidated.dailyMerged.length > 0 && (
                        <div style={{
                          background: "#ffffff", borderRadius: 12, padding: "16px 20px",
                          border: "1px solid #e3e8ee", marginTop: 16,
                        }}>
                          <div style={{ fontSize: 15, fontWeight: 600, color: "#1f2b3f", marginBottom: 8 }}>
                            Net revenue by day{primaryCurrency ? ` (${primaryCurrency})` : ""}
                          </div>
                          <RevenueChart rows={consolidated.dailyMerged} currency={primaryCurrency} />
                          {Object.keys(consolidated.netRevenueByCurrency ?? {}).length > 1 && (
                            <div style={{ fontSize: 12, color: "#8a9bb0", marginTop: 6 }}>
                              Mixed-currency stores are summed natively per day — grouped, never converted.
                            </div>
                          )}
                        </div>
                      )}
                    </>
                  ) : null}
                </div>
              </Card>
            </Layout.Section>

            {storeViews.map((sv) => (
              <Layout.Section key={sv.id}>
                <Card>
                  <InlineStack align="space-between" blockAlign="center" wrap>
                    <Text as="h3" variant="headingMd">
                      {sv.shop}
                    </Text>
                    <SyncStatus store={sv} onRecalc={onRecalc} recalculating={recalcBusy && recalcingId === sv.id} />
                  </InlineStack>
                  {recalcFetcher.data?.message && recalcingId === sv.id && recalcFetcher.state === "idle" ? (
                    <div style={{ marginTop: "8px" }}>
                      <Banner
                        tone={recalcFetcher.data.ok ? "success" : "warning"}
                        title={recalcFetcher.data.message}
                        onDismiss={undefined}
                      />
                    </div>
                  ) : null}
                  <div style={{ marginTop: "8px" }}>
                    <DriftNotice store={sv} />
                  </div>
                  <div style={{ marginTop: "8px" }}>
                    {sv.summary.orders === 0 && sv.summary.units === 0 ? (
                      <EmptyRangeNotice />
                    ) : (
                      <SummaryCards summary={sv.summary} primaryCurrency={dominantFor(sv)} />
                    )}
                  </div>
                  <div style={{ marginTop: "16px" }}>
                    <DailyTable rows={sv.daily} currency={dominantFor(sv)} />
                  </div>
                </Card>
              </Layout.Section>
            ))}

            <Layout.Section>
              <Card>
                <InlineStack align="space-between" blockAlign="center" wrap>
                  <Text as="h3" variant="headingMd">
                    Export data
                  </Text>
                  {planInfo?.plan === "FREE" ? (
                    <PolarisLink url={`/app/billing?shop=${shop}`}>Included with Pro</PolarisLink>
                  ) : null}
                </InlineStack>
                <Text as="p" variant="bodySm" tone="subdued">
                  CSV files respect the date range and tag filters you set above.
                  {planInfo?.historyClamped
                    ? ` On Free they span the same ${planInfo.historyDays}-day window shown here.`
                    : ""}
                </Text>
                {planInfo?.plan !== "FREE" ? (
                  <div style={{ marginTop: "12px" }}>
                    <InlineStack gap="200" wrap>
                      <CsvDownloadButtons shop={shop} />
                    </InlineStack>
                  </div>
                ) : (
                  <div style={{ marginTop: "12px" }}>
                    <Text as="p" variant="bodySm">
                      CSV export is part of Pro — orders and daily aggregates, straight from the
                      numbers above. Your data keeps accumulating on Free meanwhile.
                    </Text>
                    <div style={{ marginTop: "8px" }}>
                      <Button url={`/app/billing?shop=${shop}`} variant="secondary">
                        Compare plans
                      </Button>
                    </div>
                  </div>
                )}
              </Card>
            </Layout.Section>

            <Layout.Section>
              <Card>
                <Text as="h3" variant="headingMd">
                  Add another store
                </Text>
                <Text as="p" variant="bodySm" tone="subdued">
                  Enter the second store’s myshopify address. We’ll hand you a secure
                  authorization link — completing it connects the store instantly.
                </Text>
                <connectFetcher.Form method="post" onSubmit={() => undefined}>
                  <input type="hidden" name="intent" value="connect-store" />
                  <div style={{ maxWidth: "420px", marginTop: "8px" }}>
                    <TextField
                      label="Second store address"
                      labelHidden
                      name="shop"
                      value={connectShop}
                      onChange={setConnectShop}
                      placeholder="your-other-store.myshopify.com"
                      autoComplete="off"
                      connectedRight={
                        <Button submit loading={connecting}>
                          Connect
                        </Button>
                      }
                    />
                  </div>
                </connectFetcher.Form>
                {connectFetcher.data && !connectFetcher.data.ok && connectFetcher.data.message ? (
                  <div style={{ marginTop: "8px" }}>
                    <Banner tone="warning" title={connectFetcher.data.message} />
                  </div>
                ) : null}
                {connectFetcher.data?.installUrl ? (
                  <div style={{ marginTop: "8px" }}>
                    <Banner
                      tone="success"
                      title={`Almost there — authorize ${connectFetcher.data.shop}`}
                    >
                      <p>
                        <a href={connectFetcher.data.installUrl} target="_blank" rel="noreferrer">
                          Open the install authorization ↗
                        </a>{" "}
                        in a new tab and approve access. The store starts syncing the moment you
                        land back here.
                      </p>
                    </Banner>
                  </div>
                ) : null}
              </Card>
            </Layout.Section>
          </>
        )}

        <Layout.Section>
          <Card padding="300">
            <Text as="p" variant="bodySm" tone="subdued">
              Signed in for {shop}. Questions? App support replies within 48 h — use “Get support”
              on the app’s listing page.{" "}
              <a href="/privacy" target="_blank" rel="noreferrer">Privacy</a>{" · "}
              <a href="/terms" target="_blank" rel="noreferrer">Terms</a>
            </Text>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}

function dominantFor(sv: StoreView): string {
  return (
    Object.entries(sv.summary.netRevenueByCurrency).sort((a, b) => b[1] - a[1])[0]?.[0] ?? "USD"
  );
}

// Shopify needs Remix to catch thrown responses so their headers are included.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = () => ({
  "Cache-Control": "no-store, must-revalidate",
});

