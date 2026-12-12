/**
 * JUBILEE TRAP TEST — app/uninstalled must (a) cancel/forget the billing
 * subscription and (b) purge ALL metric data for the shop, leaving a clean
 * slate that reinstall can safely rebuild (spec §Quality gates: "no charge
 * after uninstall", "Uninstall cleans ALL resources").
 *
 * The Prisma surface is mocked with a recording double so tests never touch
 * prisma/dev.sqlite; we assert the EXACT cascade of deletions instead.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  calls: [] as Array<{ table: string; where: unknown }>,
  store: null as { id: number; shop: string; merchantOrgId: string } | null,
}));

vi.mock("../db.server", () => ({
  default: {
    store: {
      findUnique: async ({ where }: { where: { shop?: string; id?: number } }) =>
        h.store && (where.shop === h.store.shop || where.id === h.store.id) ? h.store : null,
      delete: async () => {
        h.calls.push({ table: "Store", where: null });
        h.store = null;
      },
    },
    aggregateHour: {
      deleteMany: async (arg: { where: unknown }) => h.calls.push({ table: "AggregateHour", where: arg.where }),
    },
    refundFact: {
      deleteMany: async (arg: { where: unknown }) => h.calls.push({ table: "RefundFact", where: arg.where }),
    },
    orderFact: {
      deleteMany: async (arg: { where: unknown }) => h.calls.push({ table: "OrderFact", where: arg.where }),
    },
    viewSetting: {
      deleteMany: async (arg: { where: unknown }) => h.calls.push({ table: "ViewSetting", where: arg.where }),
    },
    subscription: {
      deleteMany: async (arg: { where: unknown }) => h.calls.push({ table: "Subscription", where: arg.where }),
    },
  },
}));

import { purgeAllDataForUninstall } from "./ingest.server";

const SHOP = "research-engine.myshopify.com";

describe("purgeAllDataForUninstall — the Jubilee trap guard cascade", () => {
  beforeEach(() => {
    h.calls.length = 0;
    h.store = { id: 7, shop: SHOP, merchantOrgId: "uid:111" };
  });

  it("wipes aggregates, refunds, orders, the Store row, view settings AND the subscription", async () => {
    await purgeAllDataForUninstall(SHOP);

    const tables = h.calls.map((c) => c.table);
    for (const expected of [
      "OrderFact",
      "RefundFact",
      "AggregateHour",
      "Store",
      "ViewSetting",
      "Subscription",
    ]) {
      expect(tables, `expected a ${expected} purge`).toContain(expected);
    }
    // Store row itself is gone afterwards (clean slate for reinstall).
    expect(h.store).toBeNull();
  });

  it("deletes by the uninstalling shop's storeId — neighbours' data untouched in principle", async () => {
    await purgeAllDataForUninstall(SHOP);
    const whereFacts = h.calls.find((c) => c.table === "OrderFact")!.where as { storeId: number };
    expect(whereFacts.storeId).toBe(7);
  });

  it("is idempotent — repeated/late uninstall webhooks are quiet no-ops", async () => {
    await purgeAllDataForUninstall(SHOP);
    const firstPassCalls = h.calls.length;
    h.calls.length = 0;
    await expect(purgeAllDataForUninstall(SHOP)).resolves.toBeUndefined();
    // No store row anymore → only ViewSetting/Subscription sweeps still run.
    expect(h.calls.every((c) => c.table === "ViewSetting" || c.table === "Subscription")).toBe(true);
    expect(firstPassCalls).toBeGreaterThan(0);
  });
});
