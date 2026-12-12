import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { authenticateStandaloneAdmin } from "../shopify.server";
import prisma from "../db.server";
import { listScopedStores, effectivePlanForShop } from "../lib/billing.server";
import { loadViewSetting } from "../lib/settings.server";
import { parseStoredTags } from "../lib/ingest.server";
import {
  clampHistoryWindow,
  csvCell,
  csvFilename,
  gateCsvExport,
} from "../lib/billing";
import { dailyBreakdown, netRevenueOf, type FactLike, type RefundLike } from "../lib/aggregation";

/**
 * M3 CSV EXPORT (Pro+, spec: "exports CSV") — RESOURCE ROUTE.
 *   GET /app/export/orders      → one row per order fact (active filters applied)
 *   GET /app/export/aggregates  → one row per store/day rollup (active filters applied)
 *
 * NO default export: Remix treats this as a resource route and streams the
 * loader's raw Response (otherwise the document renderer would unwrap the CSV
 * into HTML). Consumed via direct download links from the dashboard.
 * Filters mirror the dashboard view (saved date range + tag include/exclude),
 * and the Free-plan history clamp applies exactly as on-screen — an export is
 * NEVER wider than what the merchant can legitimately see on their plan.
 * Denied on Free with a redirect to /app/billing (designed upsell, not a 403).
 */

const ORDER_COLUMNS = [
  { key: "store", label: "store_shop" },
  { key: "order_id", label: "shopify_order_id" },
  { key: "placed_at_utc", label: "placed_at_utc" },
  { key: "updated_at_utc", label: "updated_at_utc" },
  { key: "currency", label: "currency" },
  { key: "units", label: "units" },
  { key: "gross_revenue", label: "gross_revenue" },
  { key: "refunded", label: "refunded_amount" },
  { key: "net_revenue", label: "net_revenue" },
  { key: "tags", label: "tags" },
  { key: "cancelled", label: "cancelled" },
] as const;

const AGG_COLUMNS = [
  { key: "store", label: "store_shop" },
  { key: "day_utc", label: "day_utc" },
  { key: "orders", label: "orders" },
  { key: "units", label: "units" },
  { key: "net_revenue", label: "net_revenue" },
] as const;

export const loader = async ({ request, params }: LoaderFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const shop = session.shop;
  const dataset = params.dataset === "aggregates" ? "aggregates" : "orders";

  const plan = await effectivePlanForShop(shop);
  const gate = gateCsvExport(plan);
  if (!gate.allowed) {
    // Designed upsell state, not a cryptic 403.
    throw redirect("/app/billing?upsell=csv");
  }

  // Same view window/filter resolution as the dashboard (query overrides win).
  const url = new URL(request.url);
  const view = await loadViewSetting(shop, "dashboard");
  const nowIso = new Date().toISOString();
  const startParam = url.searchParams.get("start");
  const endParam = url.searchParams.get("end");
  const window = clampHistoryWindow(
    startParam ?? view.start,
    endParam ?? view.end,
    plan,
    nowIso,
  );

  const tagsOverrideInclude = parseTagParam(url.searchParams.get("tagsInclude"));
  const tagsOverrideExclude = parseTagParam(url.searchParams.get("tagsExclude"));
  const tagFilter = {
    include: tagsOverrideInclude ?? view.tagsInclude,
    exclude: tagsOverrideExclude ?? view.tagsExclude,
  };

  const stores = await listScopedStores(session);
  const rows: Array<Record<string, unknown>> = [];

  for (const store of stores) {
    const factRows = await prisma.orderFact.findMany({ where: { storeId: store.id } });
    const refundRows = await prisma.refundFact.findMany({ where: { storeId: store.id } });
    const facts: FactLike[] = factRows.map((r) => ({
      shopifyOrderId: r.shopifyOrderId,
      placedAt: r.placedAt,
      grossRevenue: r.grossRevenue,
      refundedAmount: r.refundedAmount,
      units: r.units,
      currency: r.currency,
      tags: parseStoredTags(r.tags),
      cancelled: r.cancelled,
    }));
    const refunds: RefundLike[] = refundRows.map((r) => ({
      shopifyOrderId: r.shopifyOrderId,
      refundId: r.refundId,
      amount: r.amount,
    }));
    const refundTotals = new Map<string, number>();
    for (const r of refunds) {
      if (!(r.amount > 0)) continue;
      refundTotals.set(r.shopifyOrderId, (refundTotals.get(r.shopifyOrderId) ?? 0) + r.amount);
    }

    if (dataset === "orders") {
      for (let i = 0; i < factRows.length; i++) {
        const fact = facts[i];
        const raw = factRows[i];
        if (!inRange(fact.placedAt, window.start, window.end)) continue;
        if (!passes(fact.tags, tagFilter)) continue;
        if (fact.cancelled) continue;
        const refundTotal = refundTotals.get(fact.shopifyOrderId) ?? 0;
        rows.push({
          store: store.shop,
          order_id: fact.shopifyOrderId,
          placed_at_utc: new Date(fact.placedAt).toISOString(),
          updated_at_utc: raw.lastUpdatedAt ? new Date(raw.lastUpdatedAt).toISOString() : "",
          currency: fact.currency,
          units: fact.units,
          gross_revenue: fact.grossRevenue,
          refunded: fact.refundedAmount ?? refundTotal,
          net_revenue: netRevenueOf(fact, fact.refundedAmount ?? refundTotal),
          tags: fact.tags.join("|"),
          cancelled: fact.cancelled ? "yes" : "no",
        });
      }
    } else {
      for (const d of dailyBreakdown(facts, refunds, tagFilter, window.start, window.end)) {
        rows.push({
          store: store.shop,
          day_utc: d.day,
          orders: d.orders,
          units: d.units,
          net_revenue: d.netRevenue,
        });
      }
    }
  }

  const columns: ReadonlyArray<{ key: string; label: string }> =
    dataset === "orders" ? ORDER_COLUMNS : AGG_COLUMNS;
  const body = toCsvText(columns, rows);
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${csvFilename(`multistore-${dataset}`, nowIso)}"`,
      "Cache-Control": "no-store",
    },
  });
};

function parseTagParam(v: string | null): string[] | null {
  if (!v) return null;
  return v.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 25);
}

function inRange(placedAt: string | Date, startIso: string, endIso: string): boolean {
  const t = new Date(placedAt).getTime();
  return t >= new Date(startIso).getTime() && t < new Date(endIso).getTime();
}

function passes(tags: string[], filter: { include: string[]; exclude: string[] }): boolean {
  const set = new Set(tags.map((t) => t.trim().toLowerCase()));
  for (const ex of filter.exclude) if (set.has(ex.toLowerCase())) return false;
  if (filter.include.length === 0) return true;
  return filter.include.some((inc) => set.has(inc.toLowerCase()));
}

// CSV serialization delegates to the SAME vitest-covered functions the tests
// assert on (csvCell/csvFilename from ./billing) — no fork drift.

function toCsvText(
  columns: ReadonlyArray<{ key: string; label: string }>,
  rows: Array<Record<string, unknown>>,
): string {
  const head = columns.map((c) => csvCell(c.label)).join(",");
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.key])).join(","));
  return [head, ...body].join("\r\n") + "\r\n";
}
