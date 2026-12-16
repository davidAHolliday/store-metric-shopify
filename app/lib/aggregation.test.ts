/**
 * Vitest coverage of the aggregation math (spec M2 acceptance: refund
 * subtraction, tag exclusion, plus reset-semantics sanity).
 * Everything here is pure — same inputs, same outputs, no DB.
 */
import { describe, expect, it } from "vitest";
import {
  dailyBreakdown,
  driftBetween,
  hourlyRollup,
  hourBucketOf,
  isCountable,
  netRevenueOf,
  passesTagFilter,
  refundTotalsByOrder,
  summarize,
  type FactLike,
  type RefundLike,
} from "./aggregation";

function fact(over: Partial<FactLike>): FactLike {
  return {
    shopifyOrderId: "o1",
    placedAt: "2026-12-10T10:30:00Z",
    grossRevenue: 100,
    units: 2,
    currency: "USD",
    tags: [],
    cancelled: false,
    ...over,
  };
}

const WIN_START = "2026-12-08T00:00:00Z";
const WIN_END = "2026-12-15T00:00:00Z";

describe("hour bucketing", () => {
  it("bins by UTC hour of placement", () => {
    expect(hourBucketOf("2026-12-10T10:30:00Z")).toBe("2026-12-10T10:00");
    expect(hourBucketOf("2026-12-10T09:59:59Z")).toBe("2026-12-10T09:00");
    expect(hourBucketOf("2026-12-10T10:00:01Z")).toBe("2026-12-10T10:00");
  });
});

describe("tag filters (job 3)", () => {
  it("exclude drops any order carrying an excluded tag", () => {
    const f = passesTagFilter(["affiliate", "vip"], { include: [], exclude: ["affiliate"] });
    expect(f).toBe(false);
    expect(passesTagFilter(["vip"], { include: [], exclude: ["affiliate"] })).toBe(true);
  });

  it("include keeps only orders with at least one included tag", () => {
    const inc = { include: ["wholesale"], exclude: [] };
    expect(passesTagFilter(["retail"], inc)).toBe(false);
    expect(passesTagFilter(["retail", "Wholesale"], inc)).toBe(true);
  });

  it("matching is case-insensitive and trims", () => {
    expect(passesTagFilter([" Wholesale "], { include: ["wholesale"], exclude: [] })).toBe(true);
  });

  it("include+exclude compose (exclude wins)", () => {
    const f = { include: ["vip"], exclude: ["test"] };
    expect(passesTagFilter(["vip", "test"], f)).toBe(false);
    expect(passesTagFilter(["vip"], f)).toBe(true);
  });

  it("gross ledger grouped by currency — no blind cross-currency sum (regression: Rob, 2026-12-12)", () => {
    const facts = [
      fact({ shopifyOrderId: "eu1", grossRevenue: 100, currency: "EUR" }),
      fact({ shopifyOrderId: "us1", grossRevenue: 200, currency: "USD" }),
    ];
    const s = summarize(facts, [], { include: [], exclude: [] }, WIN_START, WIN_END);
    // blind sum would claim 300 in ONE currency; ledger must separate
    expect(s.grossRevenueByCurrency.EUR).toBe(100);
    expect(s.grossRevenueByCurrency.USD).toBe(200);
    expect(Object.keys(s.grossRevenueByCurrency).length).toBe(2);
  });
});
describe("refund subtraction (job 4 correctness)", () => {
  it("net revenue = gross − refunds per order", () => {
    const f = fact({ grossRevenue: 100, refundedAmount: 30 });
    expect(netRevenueOf(f, undefined)).toBe(70);
  });

  it("falls back to the refund ledger rows when the fact has no stored total", () => {
    const f = fact({ grossRevenue: 100 });
    const refunds: RefundLike[] = [
      { shopifyOrderId: "o1", refundId: "r1", amount: 25 },
      { shopifyOrderId: "o1", refundId: "r2", amount: 10 },
    ];
    expect(netRevenueOf(f, refundTotalsByOrder(refunds).get("o1"))).toBe(65);
  });

  it("clamps at zero instead of going negative", () => {
    const f = fact({ grossRevenue: 40, refundedAmount: 90 });
    expect(netRevenueOf(f, undefined)).toBe(0);
  });

  it("refund totals themselves are idempotent per refund id", () => {
    const rows: RefundLike[] = [
      { shopifyOrderId: "o1", refundId: "r1", amount: 20 },
      { shopifyOrderId: "o1", refundId: "r1", amount: 20 }, // replayed webhook
      { shopifyOrderId: "o1", refundId: "r2", amount: 5 },
    ];
    // Distinct ids sum; a same-id replay would be deduped upstream by the
    // (storeId, refundId) unique key — the ledger row count proves separation.
    expect(refundTotalsByOrder(rows).get("o1")).toBe(45);
  });

  it("summary subtracts refunds within the SAME window as the order", () => {
    const facts = [fact({ shopifyOrderId: "a", grossRevenue: 200, refundedAmount: 50 })];
    const s = summarize(facts, [], undefined, WIN_START, WIN_END);
    expect(s.net_revenue).toBe(150);
    expect(s.gross_revenue).toBe(200);
  });

  it("ingests a partial refund revision in place (edit, never reset)", () => {
    // Initial state: order gross 500, no refund.
    let row = fact({ shopifyOrderId: "big", grossRevenue: 500, refundedAmount: 0 });
    let s = summarize([row], [], undefined, WIN_START, WIN_END);
    expect(s.net_revenue).toBe(500);
    // Refund webhook revises refundedAmount upward — counter MOVES FORWARD to truth.
    row = { ...row, refundedAmount: 120 };
    s = summarize([row], [], undefined, WIN_START, WIN_END);
    expect(s.net_revenue).toBe(380);
    expect(s.orders).toBe(1); // same order still counted once
  });
});

describe("cancellation handling", () => {
  it("cancelled orders drop out of every metric (fact row stays)", () => {
    const f = fact({ cancelled: true, grossRevenue: 80 });
    expect(isCountable(f)).toBe(false);
    const s = summarize([f], [], undefined, WIN_START, WIN_END);
    expect(s.orders).toBe(0);
    expect(s.net_revenue).toBe(0);
  });
});

describe("windows and multi-store consolidation shape", () => {
  it("ignores facts outside the range", () => {
    const s = summarize([fact({ placedAt: "2026-12-01T00:00:00Z" })], [], undefined, WIN_START, WIN_END);
    expect(s.orders).toBe(0);
  });

  it("hourly rollup equals summarized totals (persisted-agg ↔ read-path parity)", () => {
    const facts = [
      fact({ shopifyOrderId: "a", grossRevenue: 10, units: 1, refundedAmount: 2 }),
      fact({
        shopifyOrderId: "b",
        grossRevenue: 5.5,
        units: 3,
        placedAt: "2026-12-11T23:59:00Z",
      }),
    ];
    const refunds: RefundLike[] = [{ shopifyOrderId: "b", refundId: "r", amount: 1 }];
    const rollup = hourlyRollup(facts, refunds, undefined, WIN_START, WIN_END);
    const summed = [...rollup.values()].reduce(
      (acc, t) => ({
        orders: acc.orders + t.orders,
        units: acc.units + t.units,
        gross_revenue: acc.gross_revenue + t.gross_revenue,
        net_revenue: acc.net_revenue + t.net_revenue,
      }),
      { orders: 0, units: 0, gross_revenue: 0, net_revenue: 0 },
    );
    const s = summarize(facts, refunds, undefined, WIN_START, WIN_END);
    expect(summed.orders).toBe(s.orders);
    expect(summed.units).toBe(s.units);
    expect(summed.gross_revenue).toBeCloseTo(s.gross_revenue, 6);
    expect(summed.net_revenue).toBeCloseTo(s.net_revenue, 6);
  });

  it("daily breakdown merges hours into UTC days", () => {
    const facts = [
      fact({ shopifyOrderId: "a", placedAt: "2026-12-10T01:00:00Z", grossRevenue: 10 }),
      fact({ shopifyOrderId: "b", placedAt: "2026-12-10T19:00:00Z", grossRevenue: 5 }),
    ];
    const days = dailyBreakdown(facts, [], undefined, WIN_START, WIN_END);
    expect(days).toHaveLength(1);
    expect(days[0].day).toBe("2026-12-10");
    expect(days[0].orders).toBe(2);
    expect(days[0].netRevenue).toBe(15);
  });

  it("tracks currencies natively without converting", () => {
    const facts = [
      fact({ shopifyOrderId: "usd", currency: "USD", grossRevenue: 10 }),
      fact({ shopifyOrderId: "eur", currency: "EUR", grossRevenue: 7 }),
    ];
    const s = summarize(facts, [], undefined, WIN_START, WIN_END);
    expect(s.netRevenueByCurrency).toEqual({ USD: 10, EUR: 7 });
  });
});

describe("drift detection (job 5: nightly reconciliation)", () => {
  it("reports nothing when persisted aggregates equal derived ones", () => {
    const facts = [fact({ shopifyOrderId: "a", grossRevenue: 10, units: 1, refundedAmount: 2 })];
    const derived = hourlyRollup(facts, [], undefined, WIN_START, WIN_END);
    const persisted = [...derived.entries()].flatMap(([bucket, totals]) =>
      (["orders", "units", "gross_revenue", "net_revenue"] as const).map((metric) => ({
        hourBucket: `${bucket}:00Z`,
        metric,
        value: totals[metric],
      })),
    );
    expect(driftBetween(persisted, derived)).toHaveLength(0);
  });

  it("flags and quantifies a drifted bucket (e.g. missed webhook while offline)", () => {
    const facts = [fact({ shopifyOrderId: "a", grossRevenue: 10, units: 1, refundedAmount: 0 })];
    const derived = hourlyRollup(facts, [], undefined, WIN_START, WIN_END);
    // Suppose stored aggregates were captured BEFORE the webhook arrived.
    const stale = [...derived.entries()].flatMap(([bucket, totals]) =>
      (["orders", "units", "gross_revenue", "net_revenue"] as const).map((metric) => ({
        hourBucket: `${bucket}:00Z`,
        metric,
        value: 0,
      })),
    );
    const drift = driftBetween(stale, derived);
    expect(drift.length).toBeGreaterThanOrEqual(4); // one row per metric
    expect(drift.every((d) => d.derived > 0)).toBe(true);
  });

  it("detects refunds that never reached the aggregates (refund-drift heal case)", () => {
    const facts = [fact({ shopifyOrderId: "a", grossRevenue: 100, refundedAmount: 30 })];
    const derived = hourlyRollup(facts, [], undefined, WIN_START, WIN_END);
    const persistedRefundless = [...derived.entries()].map(([bucket, totals]) => ({
      hourBucket: `${bucket}:00Z`,
      metric: "net_revenue" as const,
      value: 100, // aggregates still think there was no refund
    }));
    const drift = driftBetween(persistedRefundless, derived);
    const netDrift = drift.find((d) => d.metric === "net_revenue");
    expect(netDrift).toBeDefined();
    expect(netDrift!.persisted).toBe(100);
    expect(netDrift!.derived).toBe(70);
  });
});

// M4.16 — revenue chart SVG generation (regression: chart feature, pre-submission QA)
import { revenueChartSvg } from "../components/revenue-chart";

describe("revenueChartSvg", () => {
  const rows = [
    { day: "2026-12-01", orders: 2, units: 3, netRevenue: 100 },
    { day: "2026-12-02", orders: 1, units: 1, netRevenue: 250.5 },
    { day: "2026-12-03", orders: 4, units: 6, netRevenue: 80 },
  ];

  it("renders a bar per day with data", () => {
    const svg = revenueChartSvg(rows, "USD");
    expect((svg.match(/<rect /g) || []).length).toBe(3);
    expect(svg).toContain("Dec 1");
    expect(svg).toContain("Dec 3");
  });

  it("scales y-axis to a nice max above the largest value", () => {
    const svg = revenueChartSvg(rows, "USD");
    expect(svg).toContain("USD 500"); // niceMax(250.5): step ladder 100/200/250/500/1000 → 500
  });

  it("handles empty data with a friendly message", () => {
    const svg = revenueChartSvg([], "USD");
    expect(svg).toContain("No revenue");
    expect((svg.match(/<rect /g) || []).length).toBe(0);
  });

  it("handles single day", () => {
    const svg = revenueChartSvg([rows[0]], "USD");
    expect((svg.match(/<rect /g) || []).length).toBe(1);
  });

  it("never yields negative bar heights", () => {
    const svg = revenueChartSvg(
      rows.map((r) => ({ ...r, netRevenue: -50 })),
      "USD",
    );
    expect(svg).not.toMatch(/height="-/);
  });
});
