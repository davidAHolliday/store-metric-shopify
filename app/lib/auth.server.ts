/**
 * Work package B1 — centralized tenant authorization for store operations.
 *
 * Every authenticated store-scoped loader/action MUST resolve its target
 * through this module BEFORE touching Shopify Admin APIs, offline sessions or
 * destructive DB rows. The verified identity comes only from
 * authenticate.admin (via the pass-through in ../shopify.server); fleet
 * membership comes only from listScopedStores (billing.server), which is the
 * single sanctioned partition scope. A store id or domain in a request payload
 * alone proves nothing — out-of-scope targets resolve to null (or a bare 404
 * Response from requireAuthorizedStore) with no information about who owns
 * them.
 */
import { authenticateStandaloneAdmin } from "../shopify.server";
import { listScopedStores, type AdminSessionLike } from "./billing.server";

/** Minimal Store shape as returned by listScopedStores. */
export interface ScopedStoreRow {
  id: number;
  shop: string;
  [key: string]: unknown;
}

export interface AuthorizedScope {
  session: AdminSessionLike;
  stores: ScopedStoreRow[];
}

/**
 * Verified session + its fleet. Callers then select targets INSIDE this scope
 * (the same pattern app.widget.data.$storeId.tsx established).
 */
export async function authorizedStoreScope(request: Request): Promise<AuthorizedScope> {
  const { session } = await authenticateStandaloneAdmin(request);
  const stores = await listScopedStores(session);
  return { session, stores };
}

/**
 * Select a target store by id or shop domain strictly INSIDE the verified
 * scope. Returns null for nonexistent AND out-of-scope targets alike (no
 * distinction leaked to the caller → no enumeration oracle).
 */
export function findAuthorizedStore(
  stores: ScopedStoreRow[],
  ref: { id?: number; shop?: string | null },
): ScopedStoreRow | null {
  if (ref.id !== undefined && Number.isInteger(ref.id) && ref.id > 0) {
    return stores.find((s) => s.id === ref.id) ?? null;
  }
  const shop = ref.shop?.trim().toLowerCase();
  if (shop) {
    return stores.find((s) => s.shop.toLowerCase() === shop) ?? null;
  }
  return null;
}

/**
 * requireAuthorizedStore — throws a bare 404 Response when the target is not
 * in the verified fleet. No Shopify API calls or DB mutations have happened
 * by the time this resolves, so a rejected request costs nothing and leaks
 * nothing.
 */
export async function requireAuthorizedStore(
  request: Request,
  ref: { id?: number; shop?: string | null },
): Promise<{ session: AdminSessionLike; store: ScopedStoreRow; stores: ScopedStoreRow[] }> {
  const { session, stores } = await authorizedStoreScope(request);
  const store = findAuthorizedStore(stores, ref);
  if (!store) {
    throw new Response("Store not found", { status: 404 });
  }
  return { session, store, stores };
}
