/**
 * Persistence/IO layer for M2 metrics: webhook ingestion, backfill,
 * reconciliation, rollup maintenance. All MATH lives in ./aggregation (pure).
 *
 * Design notes (why it behaves this way):
 * - Facts are UPSERTed keyed (storeId, shopifyOrderId). Edits/refunds revise the
 *   existing row — nothing is ever truncated — so display counters derive from
 *   durable data and CANNOT silently reset (anti-Counter stance).
 * - Refund attribution is per refund-id (RefundFact unique (storeId, refundId)),
 *   making webhook retries/replays idempotent by construction.
 * - AggregateHour rows keyed (storeId, hour_bucket, metric) per spec are
 *   rebuilt from facts on every ingest/reconcile via row upserts.
 */
import prisma from "../db.server";
import {
  driftBetween,
  hourlyRollup,
  METRICS,
  type FactLike,
  type Metric,
  type RefundLike,
} from "./aggregation";

const API_VERSION = "2026-10";
const ORDERS_ENDPOINT = (shop: string, path: string) =>
  `https://${shop}/admin/api/${API_VERSION}/${path}`;
const RECONCILE_WINDOW_DAYS = 60;
const STALE_AFTER_MS = 24 * 60 * 60 * 1000; // lazy "nightly" threshold
const MAX_PAGES = 40;

// ---------- minimal REST payload typings (defensive by design) -------------

interface RestTxn {
  kind?: string | null;
  status?: string | null;
  amount?: string | number | null;
}
interface RestRefund {
  id?: number | string | null;
  admin_graphql_api_id?: string | null;
  transactions?: RestTxn[] | null;
}
export interface RestOrder {
  id?: number | string | null;
  created_at?: string | null;
  updated_at?: string | null;
  total_price?: string | number | null;
  currency?: string | null;
  tags?: string | null;
  test?: boolean | null;
  cancelled_at?: string | null;
  line_items?: Array<{ quantity?: number | null }> | null;
  refunds?: RestRefund[] | null;
}
interface RefundWebhookPayload {
  refund?: RestRefund | null;
  order_id?: number | string | null;
  /** Some payload shapes nest order_id differently; tolerate it. */
  order?: { id?: number | string | null } | null;
}

// ---------- mapping (shared by webhooks, backfill, reconciliation) ----------

export function parseStoredTags(raw: string): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) return parsed.map(String);
    return [];
  } catch {
    return raw.split(",").map((s) => s.trim()).filter(Boolean);
  }
}

export function csvTags(raw: string | null | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((t) => t.trim())
    .filter(Boolean);
}

function num(value: string | number | null | undefined, fallback = 0): number {
  const n = typeof value === "number" ? value : parseFloat(value ?? "");
  return Number.isFinite(n) ? n : fallback;
}

/** Σ refund-kind successful transactions of one refund record. */
export function refundTxnAmount(refund: RestRefund): number {
  return (refund.transactions ?? [])
    .filter(
      (t) =>
        (t.kind ?? "refund") === "refund" &&
        (!t.status || t.status === "success" || t.status === "completed"),
    )
    .reduce((sum, t) => sum + Math.abs(num(t.amount)), 0);
}

/** REST order (webhook payload or API response) → RefundLike rows keyed by refund id. */
export function refundLikesFromOrder(rest: RestOrder): RefundLike[] {
  const orderId = String(rest.id ?? "");
  const out: RefundLike[] = [];
  for (const refund of rest.refunds ?? []) {
    const refundId = String(refund.admin_graphql_api_id ?? refund.id ?? "");
    const amount = refundTxnAmount(refund);
    if (!refundId || !(amount > 0)) continue;
    out.push({ shopifyOrderId: orderId, refundId, amount });
  }
  return out;
}

export function restOrderToFact(storeId: number, rest: RestOrder): FactLike | null {
  const id = rest.id;
  if (id === undefined || id === null) return null;
  const placedAt = rest.created_at;
  if (!placedAt) return null;
  return {
    shopifyOrderId: String(id),
    placedAt,
    grossRevenue: num(rest.total_price),
    units: (rest.line_items ?? []).reduce((sum, li) => sum + Math.max(num(li.quantity), 0), 0),
    currency: rest.currency || "USD",
    tags: csvTags(rest.tags),
    cancelled: Boolean(rest.cancelled_at),
  };
}

// ---------- raw REST helper (zero SDK surface risk; token supplied by caller) ----------

export class RestError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}


function nextPageFromLink(linkHeader: string | null): string | null {
  if (!linkHeader) return null;
  for (const part of linkHeader.split(",")) {
    if (/rel="next"/.test(part)) {
      const m = part.match(/<([^>]+)>/);
      if (m) return m[1];
    }
  }
  return null;
}

/** Page-through orders.json (250/page, Link-header cursors, hard page cap). */
export async function fetchOrdersPages(
  shop: string,
  accessToken: string,
  updatedSinceIso?: string,
): Promise<RestOrder[]> {
  // M4.21: GraphQL-only (req 2.2.4). REST implementation removed; the GraphQL
  // twin returns the same RestOrder interchange shape.
  const { fetchOrdersPagesGql } = await import("./orders-graphql.server");
  return fetchOrdersPagesGql(shop, accessToken, updatedSinceIso);
}

// ---------- store registry --------------------------------------------------
//
// M3 PARTITIONING: ensureStore/listStores accept the merchant-org partition
// key (see ./billing.ts orgIdFor). B2: pending connect requests are NO LONGER
// Store rows (they live in StoreConnectionInvite until the target store
// confirms in its own authenticated session), so ensureStore can never bind a
// store to another merchant merely because a pending request exists. Store
// rows are created WITH an org only when verified membership exists
// (connect.server confirmConnectionInvite) or from the store's OWN installing
// session (backfill on auth); webhook-driven creation without org context
// keeps the shop-anchored fallback (visible only to that shop's own sessions
// — never another merchant's). Independent installs therefore default to
// their own isolated workspace.

export async function ensureStore(shop: string, merchantOrgId = "") {
  return prisma.store.upsert({
    where: { shop },
    create: { shop, merchantOrgId },
    update: {},
  });
}

export async function listStores(merchantOrgId?: string) {
  return prisma.store.findMany({
    where: merchantOrgId ? { merchantOrgId } : undefined,
    orderBy: { createdAt: "asc" },
  });
}

export async function purgeStoreData(where: { shop?: string; id?: number }) {
  const store = where.id
    ? await prisma.store.findUnique({ where: { id: where.id } })
    : await prisma.store.findUnique({ where: { shop: where.shop! } });
  if (!store) return;
  await prisma.aggregateHour.deleteMany({ where: { storeId: store.id } });
  await prisma.refundFact.deleteMany({ where: { storeId: store.id } });
  await prisma.orderFact.deleteMany({ where: { storeId: store.id } });
  await prisma.store.delete({ where: { id: store.id } });
}

/**
 * JUBILEE TRAP GUARD (spec §Quality gates: "no charge after uninstall").
 * The single cleanup invoked by app/uninstalled: cancels/forgets the billing
 * subscription, purges EVERY metric dataset + view settings for the shop.
 * Idempotent — repeated/late webhooks are no-ops. The remote subscription
 * itself is terminated by Shopify at uninstall; our duty is to never bill
 * against or keep local state afterwards, which this guarantees.
 */
export async function purgeAllDataForUninstall(shop: string) {
  await purgeStoreData({ shop });
  await prisma.viewSetting.deleteMany({ where: { shop } });
  await prisma.subscription.deleteMany({ where: { shop } });
}

// ---------- ingestion -------------------------------------------------------

/**
 * Upsert one REST order (from webhook payload or reconciliation page):
 * - revises the OrderFact row in place,
 * - REPLACES this order's refund contributions for each embedded refund id,
 * - recomputes the fact's refundedAmount from the RefundFact ledger.
 * Idempotent under replays: identical input yields identical rows.
 */
export async function ingestRestOrder(storeId: number, rest: RestOrder): Promise<boolean> {
  const fact = restOrderToFact(storeId, rest);
  if (!fact) return false;

  const refundLikes = refundLikesFromOrder(rest);

  await prisma.$transaction(async (tx) => {
    await tx.orderFact.upsert({
      where: { storeId_shopifyOrderId: { storeId, shopifyOrderId: fact.shopifyOrderId } },
      create: {
        storeId,
        shopifyOrderId: fact.shopifyOrderId,
        placedAt: new Date(fact.placedAt),
        lastUpdatedAt: rest.updated_at ? new Date(rest.updated_at) : null,
        grossRevenue: fact.grossRevenue,
        units: fact.units,
        currency: fact.currency,
        tags: JSON.stringify(fact.tags),
        cancelled: fact.cancelled,
        refundedAmount: 0,
      },
      update: {
        placedAt: new Date(fact.placedAt),
        lastUpdatedAt: rest.updated_at ? new Date(rest.updated_at) : null,
        grossRevenue: fact.grossRevenue,
        units: fact.units,
        currency: fact.currency,
        tags: JSON.stringify(fact.tags),
        cancelled: fact.cancelled,
      },
    });

    for (const rl of refundLikes) {
      await tx.refundFact.upsert({
        where: { storeId_refundId: { storeId, refundId: rl.refundId } },
        create: {
          storeId,
          shopifyOrderId: rl.shopifyOrderId,
          refundId: rl.refundId,
          amount: rl.amount,
        },
        update: { amount: rl.amount },
      });
    }

    const agg = await tx.refundFact.aggregate({
      _sum: { amount: true },
      where: { storeId, shopifyOrderId: fact.shopifyOrderId },
    });
    await tx.orderFact.update({
      where: { storeId_shopifyOrderId: { storeId, shopifyOrderId: fact.shopifyOrderId } },
      data: { refundedAmount: agg._sum.amount ?? 0 },
    });
  });
  return true;
}

/** Rebuild this store's AggregateHour rows from facts (full rollup, row upserts). */
export async function rollupStore(storeId: number): Promise<number> {
  const facts = (await prisma.orderFact.findMany({ where: { storeId } })).map<FactLike>((r) => ({
    shopifyOrderId: r.shopifyOrderId,
    placedAt: r.placedAt,
    grossRevenue: r.grossRevenue,
    refundedAmount: r.refundedAmount,
    units: r.units,
    currency: r.currency,
    tags: parseStoredTags(r.tags),
    cancelled: r.cancelled,
  }));
  const refunds = (
    await prisma.refundFact.findMany({
      where: { storeId },
      select: { shopifyOrderId: true, refundId: true, amount: true },
    })
  ).map<RefundLike>((r) => ({ shopifyOrderId: r.shopifyOrderId, refundId: r.refundId, amount: r.amount }));

  const rollup = hourlyRollup(facts, refunds);
  const rows: Array<{ storeId: number; hourBucket: Date; metric: Metric; value: number }> = [];
  for (const [bucket, totals] of rollup) {
    for (const metric of METRICS) {
      rows.push({ storeId, hourBucket: new Date(`${bucket}:00Z`), metric, value: totals[metric] });
    }
  }
  for (let i = 0; i < rows.length; i += 200) {
    const chunk = rows.slice(i, i + 200);
    await prisma.$transaction(
      chunk.map((row) =>
        prisma.aggregateHour.upsert({
          where: {
            storeId_hourBucket_metric: {
              storeId: row.storeId,
              hourBucket: row.hourBucket,
              metric: row.metric,
            },
          },
          create: row,
          update: { value: row.value },
        }),
      ),
    );
  }
  return rows.length;
}

export async function touchSync(storeId: number) {
  await prisma.store.update({ where: { id: storeId }, data: { lastSyncedAt: new Date() } });
}

// ---------- webhook handlers ------------------------------------------------

export async function handleOrderWebhook(shop: string, payload: RestOrder): Promise<void> {
  const store = await ensureStore(shop);
  await ingestRestOrder(store.id, payload);
  await rollupStore(store.id);
  await touchSync(store.id);
}

export async function handleRefundWebhook(shop: string, payload: RefundWebhookPayload): Promise<void> {
  const store = await ensureStore(shop);
  const orderId = String(payload.order_id ?? payload.order?.id ?? "");
  const refund = payload.refund ?? null;
  const refundId = refund ? String(refund.admin_graphql_api_id ?? refund.id ?? "") : "";
  if (!orderId || !refundId) return;
  const amount = refundTxnAmount(refund ?? {});

  // Replace THIS refund's ledger row(s), then recompute the order's total
  // refunded amount from the ledger — idempotent & revision-safe.
  await prisma.$transaction(async (tx) => {
    await tx.refundFact.upsert({
      where: { storeId_refundId: { storeId: store.id, refundId } },
      create: { storeId: store.id, shopifyOrderId: orderId, refundId, amount },
      update: { amount },
    });
    const agg = await tx.refundFact.aggregate({
      _sum: { amount: true },
      where: { storeId: store.id, shopifyOrderId: orderId },
    });
    await tx.orderFact.updateMany({
      where: { storeId: store.id, shopifyOrderId: orderId },
      data: { refundedAmount: agg._sum.amount ?? 0 },
    });
  });
  await rollupStore(store.id);
  await touchSync(store.id);
}

export async function recordWebhookReceipt(webhookId: string, topic: string) {
  await prisma.webhookReceipt.create({ data: { id: webhookId, topic } }).catch(() => {
    /* duplicate → idempotent retry */
  });
}

// ---------- backfill & reconciliation --------------------------------------

export async function backfillStore(
  shop: string,
  accessToken: string,
  opts: { days?: number; merchantOrgId?: string } = {},
): Promise<{ orders: number }> {
  const store = await ensureStore(shop, opts.merchantOrgId ?? "");
  const since = new Date(Date.now() - (opts.days ?? RECONCILE_WINDOW_DAYS) * 86400_000);
  const orders = await fetchOrdersPages(shop, accessToken, since.toISOString());
  let ingested = 0;
  for (const o of orders) {
    if (await ingestRestOrder(store.id, o)) ingested++;
  }
  await rollupStore(store.id);
  await prisma.store.update({
    where: { id: store.id },
    data: {
      lastReconciledAt: new Date(),
      // M4.21d: a successful backfill IS a sync — update lastSyncedAt even
      // when every order already existed (upsert-noops). The card badge
      // otherwise shows "Last synced: 8d ago" right after a fresh, healthy
      // backfill (Rob, 2026-12-20).
      lastSyncedAt: orders.length > 0 ? new Date() : undefined,
      driftFlag: false,
      driftDetail: null,
    },
  });
  return { orders: ingested };
}

export interface ReconcileResult {
  ordersRefreshed: number;
  driftFound: number;
  driftDetail: string;
  reconciledAt: string;
}

/**
 * Incremental reconciliation: refetch orders updated since the last run (with a
 * 6h overlap), apply them onto facts (healing any missed webhooks), rebuild
 * aggregates, and compare the pre-repair snapshot against the corrected one.
 * Drift discovered here is FIXED by construction; the detail is surfaced in UI.
 */
export async function reconcileStore(
  shop: string,
  accessToken: string,
  opts: { forceFull?: boolean } = {},
): Promise<ReconcileResult> {
  const store = await ensureStore(shop);
  const last = await prisma.store.findUniqueOrThrow({ where: { id: store.id } });

  let sinceMs = Date.now() - RECONCILE_WINDOW_DAYS * 86400_000;
  if (!opts.forceFull && last.lastReconciledAt) {
    sinceMs = Math.min(sinceMs, last.lastReconciledAt.getTime() - 6 * 3600_000);
  }

  const before = await prisma.aggregateHour.findMany({ where: { storeId: store.id } });
  const persistedSet = new Set(
    before.map((r) => `${r.hourBucket.toISOString()}|${r.metric}`),
  );

  const orders = await fetchOrdersPages(
    shop,
    accessToken,
    new Date(sinceMs).toISOString(),
  );
  let refreshed = 0;
  for (const o of orders) {
    if (await ingestRestOrder(store.id, o)) refreshed++;
  }
  await rollupStore(store.id);

  // Post-repair drift: persisted-before vs freshly-derived over settled hours.
  const facts = (await prisma.orderFact.findMany({ where: { storeId: store.id } })).map<FactLike>(
    (r) => ({
      shopifyOrderId: r.shopifyOrderId,
      placedAt: r.placedAt,
      grossRevenue: r.grossRevenue,
      refundedAmount: r.refundedAmount,
      units: r.units,
      currency: r.currency,
      tags: parseStoredTags(r.tags),
      cancelled: r.cancelled,
    }),
  );
  const refunds = (
    await prisma.refundFact.findMany({
      where: { storeId: store.id },
      select: { shopifyOrderId: true, refundId: true, amount: true },
    })
  ).map<RefundLike>((r) => ({ shopifyOrderId: r.shopifyOrderId, refundId: r.refundId, amount: r.amount }));
  const derived = hourlyRollup(facts, refunds);
  const settledDerived = new Map(
    [...derived].filter(([bucket]) => new Date(`${bucket}:00Z`).getTime() < sinceMs),
  );
  const drift = driftBetween(
    before.map((r) => ({
      hourBucket: r.hourBucket.toISOString(),
      metric: r.metric as Metric,
      value: r.value,
    })),
    settledDerived,
  ).filter((d) => persistedSet.has(`${d.hourBucket}|${d.metric}`));

  const reconciledAt = new Date();
  await prisma.store.update({
    where: { id: store.id },
    data: {
      lastReconciledAt: reconciledAt,
      lastSyncedAt: orders.length > 0 ? reconciledAt : last.lastSyncedAt,
      driftFlag: drift.length > 0,
      driftDetail:
        drift.length > 0
          ? JSON.stringify(drift.slice(0, 5)).slice(0, 900)
          : null,
    },
  });

  return {
    ordersRefreshed: refreshed,
    driftFound: drift.length,
    driftDetail:
      drift.length > 0
        ? `${drift.length} aggregate row(s) had drifted and were corrected from the Orders API`
        : "no drift — persisted aggregates already matched the Orders API",
    reconciledAt: reconciledAt.toISOString(),
  };
}

/** Lazy "nightly" trigger: runs at most once per STALE_AFTER_MS per store. */
export async function reconcileIfStale(shop: string, accessToken: string): Promise<ReconcileResult | null> {
  const store = await prisma.store.findUnique({ where: { shop } });
  if (!store) return null;
  if (store.lastReconciledAt && Date.now() - store.lastReconciledAt.getTime() < STALE_AFTER_MS) {
    return null;
  }
  return reconcileStore(shop, accessToken);
}

// ---------- webhook subscription hygiene -----------------------------------

const WEBHOOK_SUBSCRIPTIONS: ReadonlyArray<{ topic: string; path: string }> = [
  { topic: "orders/create", path: "orders/create" },
  { topic: "orders/updated", path: "orders/update" },
  { topic: "refunds/create", path: "refunds/create" },
  // NOTE: app/subscriptions/update + GDPR + app lifecycle topics are
  // PLATFORM-PROVISIONED from shopify.app.toml at version release — manual
  // REST creation 422s ('Invalid topic'). Runtime list = metric topics only.
  // app/subscriptions/update (M3 billing) is PLATFORM-MANAGED via
  // shopify.app.toml — the REST webhook API rejects it (422 invalid topic,
  // same class as the GDPR topics fix M2.6b), so it must NOT be attempted
  // here. Plan state additionally self-heals: afterAuth + every /app/billing
  // load call syncSubscriptionFromShopify() (GraphQL currentAppInstallation),
  // so gating is correct even before the TOML subscription delivers.
  // GDPR topics (customers/data_request, customers/redact, shop/redact) are
  // PLATFORM-MANAGED via shopify.app.toml — Shopify provisions them at install
  // and the REST webhook API rejects manual creation (404 'topic not found'),
  // so they must NOT be in this runtime list (banner-noise bug, M2.6b).
];

/** Ensure all M2 webhook topics are subscribed at the current app URL (GraphQL). */
export async function ensureWebhooks(shop: string, accessToken: string, appUrl: string) {
  const base = `${appUrl}/webhooks/`;
  const { adminGraphql } = await import("./billing.server");
  // list existing (GraphQL webhookSubscriptions)
  const listQ = `query { webhookSubscriptions(first: 50) { edges { node { topic endpoint { __typename ... on WebhookHttpEndpoint { callbackUrl } } } } } }`;
  const listed = await adminGraphql<{
    webhookSubscriptions: { edges: Array<{ node: { topic: string; endpoint: { callbackUrl?: string } } }> };
  }>(shop, accessToken, listQ);
  // Normalize both sides to slash-form ("ORDERS_CREATE" -> "orders/create")
  const enumToSlash = (t: string) => t.toLowerCase().replace(/_/g, "/");
  const have = new Set(
    (listed.webhookSubscriptions?.edges ?? []).map((e) =>
      `${enumToSlash(String(e.node.topic))}@${(e.node.endpoint as { callbackUrl?: string })?.callbackUrl ?? ""}`.toLowerCase(),
    ),
  );
  const created: string[] = [];
  for (const s of WEBHOOK_SUBSCRIPTIONS) {
    const key = `${s.topic.toLowerCase()}@${base}${s.path}`.toLowerCase();
    if (have.has(key)) continue;
    const mutation = `
      mutation webhookSubscriptionCreate($topic: WebhookSubscriptionTopic!, $url: URL!) {
        webhookSubscriptionCreate(topic: $topic, webhookSubscription: { callbackUrl: $url, format: JSON }) {
          userErrors { field message }
          webhookSubscription { id }
        }
      }`;
    // GraphQL enum format: "orders/create" -> "ORDERS_CREATE"
    const topicEnum = s.topic.toUpperCase().replace("/", "_");
    const res = await adminGraphql<{
      webhookSubscriptionCreate: {
        userErrors: Array<{ message: string }>;
        webhookSubscription: { id: string } | null;
      };
    }>(shop, accessToken, mutation, {
      topic: topicEnum,
      url: `${base}${s.path}`,
    });
    const errs = res.webhookSubscriptionCreate?.userErrors ?? [];
    const taken = errs.filter((e) => /already been taken/i.test(e.message));
    const fatal = errs.filter((e) => !/already been taken/i.test(e.message));
    if (fatal.length) {
      throw new Error(`webhook create ${s.topic}: ${fatal.map((e) => e.message).join("; ")}`);
    }
    // "already taken" = another process registered it first; count as existing
    if (!taken.length) created.push(s.topic);
  }
  return { created, existing: WEBHOOK_SUBSCRIPTIONS.length - created.length };
}
