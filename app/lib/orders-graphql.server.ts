/**
 * M4.21 — GraphQL orders ingestion (replaces REST orders.json backfill).
 *
 * Requirement 2.2.4: new public apps must be GraphQL-exclusive. This module
 * speaks pure GraphQL Admin API:
 *   - orders(query:"updated_at>=X", first:250, reverse:true) with pageInfo
 *     cursor pagination (replaces REST Link-header paging)
 *   - refunds nested per order (refundSet) — mapped onto the RestOrder shape
 *     so ingestRestOrder keeps working unchanged (single mapping path).
 *
 * The RestOrder interface stays as the internal interchange type; it is no
 * longer fetched from a REST endpoint.
 */
import { adminGraphql } from "./billing.server";

export interface GqlOrderPage {
  orders: Array<RestShape>;
  pageInfo: { hasNextPage: boolean; endCursor: string | null };
}

interface RestShape {
  id: string; // gid://shopify/Order/123
  name: string;
  createdAt: string;
  updatedAt: string;
  currentTotalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
  tags: string[];
  test: boolean;
  cancelledAt: string | null;
  lineItems: { edges: Array<{ node: { quantity: number } }> };
  refunds: {
    edges: Array<{
      node: {
        id: string;
        createdAt: string;
        transactions: {
          edges: Array<{
            node: { kind: string; amountSet: { shopMoney: { amount: string } } };
          }>;
        };
      };
    }>;
  };
}

const ORDERS_QUERY = `
  query OrdersBackfill($query: String!, $cursor: String) {
    orders(first: 250, after: $cursor, query: $query, reverse: true) {
      edges {
        node {
          id
          name
          createdAt
          updatedAt
          cancelledAt
          test
          tags
          currentTotalPriceSet { shopMoney { amount currencyCode } }
          lineItems(first: 100) { edges { node { quantity } } }
          refunds(first: 20) {
            edges {
              node {
                id
                createdAt
                transactions(first: 50) {
                  edges {
                    node { kind amountSet { shopMoney { amount } } }
                  }
                }
              }
            }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }
`;

function gidToNumeric(gid: string): string {
  const m = gid.match(/(\d+)$/);
  return m ? m[1] : gid;
}

/** Map a GraphQL order node onto the legacy RestOrder interchange shape. */
export function gqlOrderToRest(node: RestShape): import("./ingest.server").RestOrder {
  const refunds = (node.refunds?.edges ?? []).map((e) => ({
    id: e.node.id,
    created_at: e.node.createdAt,
    // sum only refund-kind transactions (exclude authorization etc.);
    // transactions is a connection — unwrap edges
    transactions: (e.node.transactions?.edges ?? [])
      .map((te) => te.node)
      .filter((t) => (t.kind ?? "").toLowerCase() === "refund")
      .map((t) => ({ amount: t.amountSet?.shopMoney?.amount ?? "0" })),
  }));
  return {
    id: gidToNumeric(node.id),
    created_at: node.createdAt,
    updated_at: node.updatedAt,
    total_price: node.currentTotalPriceSet?.shopMoney?.amount ?? "0",
    currency: node.currentTotalPriceSet?.shopMoney?.currencyCode ?? "USD",
    tags: (node.tags ?? []).join(","),
    test: node.test,
    cancelled_at: node.cancelledAt,
    line_items: (node.lineItems?.edges ?? []).map((e) => ({ quantity: e.node.quantity })),
    refunds,
  };
}

/** GraphQL twin of the old REST fetchOrdersPages — same return contract. */
export async function fetchOrdersPagesGql(
  shop: string,
  accessToken: string,
  updatedSinceIso?: string,
): Promise<import("./ingest.server").RestOrder[]> {
  const out: import("./ingest.server").RestOrder[] = [];
  const query = updatedSinceIso
    ? `updated_at:>=${updatedSinceIso} status:any`
    : "status:any";
  let cursor: string | null = null;
  for (let page = 0; page < 20; page++) {
    type OrdersPage = {
      orders: {
        edges: Array<{ node: RestShape }>;
        pageInfo: { hasNextPage: boolean; endCursor: string | null };
      };
    };
    const data: OrdersPage = await adminGraphql<OrdersPage>(
      shop, accessToken, ORDERS_QUERY, { query, cursor });
    for (const edge of data.orders?.edges ?? []) {
      out.push(gqlOrderToRest(edge.node));
    }
    if (!data.orders?.pageInfo?.hasNextPage) break;
    cursor = data.orders.pageInfo.endCursor;
  }
  return out;
}
