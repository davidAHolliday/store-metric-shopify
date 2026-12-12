import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { authenticateStandaloneAdmin } from "../shopify.server";
import { listScopedStores } from "../lib/billing.server";
import { buildWidgetData } from "../lib/widget.server";

/**
 * Internal data feed for the /app/widget live preview (M4.9).
 * Scope-checked: storeId must belong to the session's merchant org.
 * Mirrors the public /widget/:storeId data source so preview === production.
 */
export const loader = async ({ params, request }: LoaderFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const storeId = Number(params.storeId);
  if (!Number.isInteger(storeId) || storeId <= 0) {
    return json({ error: "bad storeId" }, { status: 400 });
  }
  const stores = await listScopedStores(session);
  const owned = stores.some((s) => s.id === storeId);
  if (!owned) {
    return json({ error: "store not in your fleet" }, { status: 403 });
  }
  const data = await buildWidgetData(storeId);
  if (!data) return json({ error: "store not found" }, { status: 404 });
  return json(data, { headers: { "Cache-Control": "no-store" } });
};
