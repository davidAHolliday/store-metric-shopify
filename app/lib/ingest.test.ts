/**
 * Mapping tests: REST order payloads (webhooks + reconciliation feed) → facts.
 * Proves webhook ingestion math INCLUDING refunds embedded in orders/update.
 */
import { describe, expect, it } from "vitest";
import {
  csvTags,
  parseStoredTags,
  refundLikesFromOrder,
  refundTxnAmount,
  restOrderToFact,
  type RestOrder,
} from "./ingest.server";

function restOrder(over: Record<string, unknown>): RestOrder {
  return {
    id: 555001,
    created_at: "2026-12-11T09:15:00-05:00", // shop-tz style like real payloads
    updated_at: "2026-12-11T14:16:02Z",
    total_price: "129.99",
    currency: "CAD",
    tags: "partner,vip",
    test: false,
    cancelled_at: null,
    line_items: [{ quantity: 1 }, { quantity: 3 }],
    refunds: [],
    ...over,
  } as RestOrder;
}

describe("restOrderToFact", () => {
  it("maps a normal order", () => {
    const f = restOrderToFact(1, restOrder({}));
    expect(f).not.toBeNull();
    expect(f!.shopifyOrderId).toBe("555001");
    expect(f!.grossRevenue).toBe(129.99);
    expect(f!.units).toBe(4);
    expect(f!.currency).toBe("CAD");
    expect(f!.tags).toEqual(["partner", "vip"]);
    expect(f!.cancelled).toBe(false);
  });

  it("marks cancelled orders without dropping the row", () => {
    const f = restOrderToFact(1, restOrder({ cancelled_at: "2026-12-11T15:00:00Z" }));
    expect(f!.cancelled).toBe(true);
  });

  it("returns null for payload fragments without id or created_at", () => {
    expect(restOrderToFact(1, {} as RestOrder)).toBeNull();
    expect(restOrderToFact(1, restOrder({ created_at: null }))).toBeNull();
  });
});

describe("refund extraction from orders/update payloads", () => {
  it("sums successful refund-kind transactions only", () => {
    const order = restOrder({
      refunds: [
        {
          id: 99001,
          transactions: [
            { kind: "refund", status: "success", amount: "20.00" },
            { kind: "suggested_refund", status: "pending", amount: "99.00" },
            { kind: "authorization", status: "success", amount: "500.00" },
          ],
        },
      ],
    });
    const likes = refundLikesFromOrder(order);
    expect(likes).toHaveLength(1);
    expect(likes[0].refundId).toBe("99001");
    expect(likes[0].amount).toBe(20);
  });

  it("handles multiple refunds and multiple transactions", () => {
    const order = restOrder({
      refunds: [
        { id: 99001, transactions: [{ kind: "refund", status: "success", amount: "10.50" }] },
        {
          id: 99002,
          transactions: [
            { kind: "refund", status: "success", amount: "3.25" },
            { kind: "refund", status: "success", amount: "1.25" },
          ],
        },
      ],
    });
    expect(refundLikesFromOrder(order).reduce((s, r) => s + r.amount, 0)).toBe(15);
  });

  it("ignores empty/failed refund shells", () => {
    const order = restOrder({
      refunds: [
        { id: 99003, transactions: [] },
        { id: null, transactions: [{ kind: "refund", status: "failure", amount: "5" }] },
      ],
    });
    expect(refundLikesFromOrder(order)).toHaveLength(0);
  });

  it("prefers admin_graphql_api_id as the stable refund key", () => {
    const order = restOrder({
      refunds: [
        {
          id: 7,
          admin_graphql_api_id: "gid://shopify/Refund/99009",
          transactions: [{ kind: "refund", status: "success", amount: "8" }],
        },
      ],
    });
    expect(refundLikesFromOrder(order)[0].refundId).toBe("gid://shopify/Refund/99009");
  });
});

describe("tags transport formats", () => {
  it("splits REST csv tag strings and trims blanks", () => {
    expect(csvTags("a,b ,  c,,d")).toEqual(["a", "b", "c", "d"]);
    expect(csvTags(null)).toEqual([]);
  });

  it("parses the stored JSON representation back into arrays", () => {
    expect(parseStoredTags('["x","y"]')).toEqual(["x", "y"]);
    expect(parseStoredTags("")).toEqual([]);
    expect(parseStoredTags("not-json,fallback")).toEqual(["not-json", "fallback"]);
  });
});

describe("refund transaction edge cases", () => {
  it("missing/odd statuses on refund kind still count (some gateway payloads lack status)", () => {
    expect(refundTxnAmount({ transactions: [{ kind: "refund", amount: "5" }] })).toBe(5);
    expect(refundTxnAmount({})).toBe(0);
  });
});
