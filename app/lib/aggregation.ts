/**
 * Pure aggregation math for MultiStore Metrics (M2).
 *
 * NOTHING here touches Prisma/IO — every function takes plain rows and returns
 * plain results, so the exact numbers merchants see are covered by vitest.
 *
 * Definitions (locked — see spec §BUILD-B "SYNC CORRECTNESS"):
 * - Bucketing: an order lives in the UTC hour of its placement (created_at).
 * - gross_revenue = order.total_price at ingest (pre-refund), in shop currency.
 * - refunds       = Σ successful "refund"-kind transactions, attributed to the
 *                   ORDER's bucket (net revenue for a period never moves when
 *                   a refund lands outside the viewed range).
 * - net_revenue   = gross_revenue − refunds.
 * - orders        = count of non-cancelled, non-test-flagged orders (unless the
 *                   merchant's tag filters say otherwise — test orders surface
 *                   via their tags; merchants control inclusion).
 * - units         = Σ line_item quantities, cancellation rules as above.
 * - Tag filters:  include = order must carry AT LEAST ONE include tag;
 *                 exclude = order carrying ANY exclude tag drops out.
 * - NO RESET SEMANTICS: all results are derived from persisted facts. Nothing
 *   zeroes a counter; revisions (edits/refunds/cancellations) UP-correct the
 *   same fact rows. This is the deliberate anti-"Counter reset" stance.
 */

export interface FactLike {
  shopifyOrderId: string;
  placedAt: string | Date;
  grossRevenue: number;
  /** Direct refund total (mutated fact). Overrides refundRows for this order when present. */
  refundedAmount?: number;
  units: number;
  currency: string;
  /** Order tags as an array (caller parses the stored JSON string). */
  tags: string[];
  cancelled: boolean;
}

export interface RefundLike {
  shopifyOrderId: string;
  refundId: string;
  amount: number;
}

export interface TagFilter {
  include: string[];
  exclude: string[];
}

export const METRICS = ["orders", "units", "gross_revenue", "net_revenue"] as const;
export type Metric = (typeof METRICS)[number];

export interface BucketTotals extends Record<Metric, number> {}

export interface Summary extends BucketTotals {
  /** Revenue keyed by currency (shop-native; no FX conversion per spec non-goal). */
  netRevenueByCurrency: Record<string, number>;
  grossRevenueByCurrency: Record<string, number>;
}

const EMPTY_TAG_FILTER: TagFilter = { include: [], exclude: [] };

export function roundMoney(n: number): number {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

export function hourBucketOf(dateLike: string | Date): string {
  const d = new Date(dateLike);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}-${String(
    d.getUTCDate(),
  ).padStart(2, "0")}T${String(d.getUTCHours()).padStart(2, "0")}:00`;
}

/** Only orders inside [start, end) UTC pass the window. */
export function inWindow(dateLike: string | Date, startIso?: string, endIso?: string): boolean {
  const t = new Date(dateLike).getTime();
  if (startIso && t < new Date(startIso).getTime()) return false;
  if (endIso && t >= new Date(endIso).getTime()) return false;
  return true;
}

export function passesTagFilter(tags: string[], filter: TagFilter = EMPTY_TAG_FILTER): boolean {
  const set = new Set(tags.map((t) => t.trim().toLowerCase()).filter(Boolean));
  for (const ex of filter.exclude) {
    if (set.has(ex.trim().toLowerCase())) return false;
  }
  if (filter.include.length === 0) return true;
  return filter.include.some((inc) => set.has(inc.trim().toLowerCase()));
}

/** Contributes to metrics? Cancelled orders opt out entirely (revised fact stays row-stable). */
export function isCountable(fact: FactLike): boolean {
  return !fact.cancelled;
}

export function refundTotalsByOrder(refunds: RefundLike[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const r of refunds) {
    if (!(r.amount > 0)) continue;
    totals.set(r.shopifyOrderId, (totals.get(r.shopifyOrderId) ?? 0) + r.amount);
  }
  return totals;
}

export function netRevenueOf(fact: FactLike, refundTotalForOrder: number | undefined): number {
  const refunded =
    fact.refundedAmount !== undefined && fact.refundedAmount !== null
      ? fact.refundedAmount
      : (refundTotalForOrder ?? 0);
  return roundMoney(Math.max(fact.grossRevenue - Math.min(refunded, fact.grossRevenue), 0));
}

/**
 * Zero-out Contribution of one fact against filters/window.
 * Returns null when the fact passes nothing.
 */
interface Contribution {
  bucket: string;
  orders: number;
  units: number;
  grossRevenue: number;
  netRevenue: number;
  currency: string;
  netRevenueNative: number;
  grossRevenueNative: number;
}

export function contributionOf(
  fact: FactLike,
  opts: {
    refundTotalForOrder?: number;
    filter?: TagFilter;
    startIso?: string;
    endIso?: string;
  },
): Contribution | null {
  if (!inWindow(fact.placedAt, opts.startIso, opts.endIso)) return null;
  if (!passesTagFilter(fact.tags, opts.filter ?? EMPTY_TAG_FILTER)) return null;
  if (!isCountable(fact)) return null;
  return {
    bucket: hourBucketOf(fact.placedAt),
    orders: 1,
    units: fact.units,
    grossRevenue: roundMoney(fact.grossRevenue),
    netRevenue: netRevenueOf(fact, opts.refundTotalForOrder),
    currency: fact.currency,
    netRevenueNative: netRevenueOf(fact, opts.refundTotalForOrder),
    grossRevenueNative: fact.grossRevenue,
  };
}

/** Hourly rollup: the same shape persisted into AggregateHour(store_id, hour_bucket, metric). */
export function hourlyRollup(
  facts: FactLike[],
  refunds: RefundLike[],
  filter: TagFilter = EMPTY_TAG_FILTER,
  startIso?: string,
  endIso?: string,
): Map<string, BucketTotals> {
  const refundTotals = refundTotalsByOrder(refunds);
  const out = new Map<string, BucketTotals>();
  for (const fact of facts) {
    const c = contributionOf(fact, {
      refundTotalForOrder: refundTotals.get(fact.shopifyOrderId),
      filter,
      startIso,
      endIso,
    });
    if (!c) continue;
    let row = out.get(c.bucket);
    if (!row) {
      row = { orders: 0, units: 0, gross_revenue: 0, net_revenue: 0 };
      out.set(c.bucket, row);
    }
    row.orders += c.orders;
    row.units += c.units;
    row.gross_revenue = roundMoney(row.gross_revenue + c.grossRevenue);
    row.net_revenue = roundMoney(row.net_revenue + c.netRevenue);
  }
  return out;
}

/** Headline summary over a filtered/windowed fact set (per store or consolidated). */
export function summarize(
  facts: FactLike[],
  refunds: RefundLike[],
  filter: TagFilter = EMPTY_TAG_FILTER,
  startIso?: string,
  endIso?: string,
): Summary {
  const totals: BucketTotals = { orders: 0, units: 0, gross_revenue: 0, net_revenue: 0 };
  const byCurrency: Record<string, number> = {};
  const grossByCurrency: Record<string, number> = {};
  const refundTotals = refundTotalsByOrder(refunds);

  for (const fact of facts) {
    const c = contributionOf(fact, {
      refundTotalForOrder: refundTotals.get(fact.shopifyOrderId),
      filter,
      startIso,
      endIso,
    });
    if (!c) continue;
    totals.orders += c.orders;
    totals.units += c.units;
    totals.gross_revenue = roundMoney(totals.gross_revenue + c.grossRevenue);
    totals.net_revenue = roundMoney(totals.net_revenue + c.netRevenue);
    byCurrency[c.currency] = roundMoney((byCurrency[c.currency] ?? 0) + c.netRevenueNative);
    grossByCurrency[c.currency] = roundMoney((grossByCurrency[c.currency] ?? 0) + c.grossRevenueNative);
  }

  return { ...totals, netRevenueByCurrency: byCurrency, grossRevenueByCurrency: grossByCurrency };
}

/**
 * Day-level table for per-store drilldown (UTC days).
 * Ordered chronologically ascending.
 */
export function dailyBreakdown(
  facts: FactLike[],
  refunds: RefundLike[],
  filter: TagFilter = EMPTY_TAG_FILTER,
  startIso?: string,
  endIso?: string,
): Array<{ day: string; orders: number; units: number; netRevenue: number }> {
  const rollup = hourlyRollup(facts, refunds, filter, startIso, endIso);
  const byDay = new Map<string, BucketTotals>();
  for (const [hour, totals] of rollup) {
    const day = hour.slice(0, 10);
    let row = byDay.get(day);
    if (!row) {
      row = { orders: 0, units: 0, gross_revenue: 0, net_revenue: 0 };
      byDay.set(day, row);
    }
    row.orders += totals.orders;
    row.units += totals.units;
    row.gross_revenue = roundMoney(row.gross_revenue + totals.gross_revenue);
    row.net_revenue = roundMoney(row.net_revenue + totals.net_revenue);
  }
  return [...byDay.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([day, t]) => ({
      day,
      orders: t.orders,
      units: t.units,
      netRevenue: t.net_revenue,
    }));
}

/**
 * Drift detector for reconciliation: given pre-built persisted aggregates and a
 * freshly-derived rollup over the same window, list mismatching
 * (bucket, metric, persistedValue, derivedValue) triples. An empty list means
 * the persisted AggregateHour rows match reality; a non-empty list is what the
 * nightly heal repairs (and what the UI surfaces as "drift detected").
 */
export function driftBetween(
  persisted: Array<{ hourBucket: string; metric: Metric; value: number }>,
  derived: Map<string, BucketTotals>,
  tolerance = 0.005,
): Array<{ hourBucket: string; metric: Metric; persisted: number; derived: number }> {
  const out: Array<{ hourBucket: string; metric: Metric; persisted: number; derived: number }> = [];
  // Persisted rows arrive as full ISO timestamps from the DB; derived keys are
  // `YYYY-MM-DDTHH:00` buckets — normalize both sides before comparing.
  const persistedMap = new Map<string, number>();
  for (const row of persisted) {
    try {
      persistedMap.set(`${hourBucketOf(row.hourBucket)}|${row.metric}`, row.value);
    } catch {
      // unparseable bucket → skip (nothing to compare)
    }
  }
  const keys = new Set<string>([...persistedMap.keys()]);
  for (const [bucket, totals] of derived) {
    for (const metric of METRICS) {
      keys.add(`${bucket}|${metric}`);
    }
  }
  for (const key of keys) {
    const sep = key.lastIndexOf("|");
    const bucket = key.slice(0, sep);
    const metric = key.slice(sep + 1) as Metric;
    const persistedVal = persistedMap.get(key) ?? 0;
    const derivedVal = derived.get(bucket)?.[metric] ?? 0;
    if (Math.abs(persistedVal - derivedVal) > tolerance) {
      out.push({ hourBucket: bucket, metric, persisted: persistedVal, derived: derivedVal });
    }
  }
  return out.sort((a, b) => (a.hourBucket < b.hourBucket ? -1 : a.hourBucket > b.hourBucket ? 1 : 0));
}
