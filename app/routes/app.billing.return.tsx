import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { authenticateStandaloneAdmin } from "../shopify.server";
import { verifiedEntitlementForShop } from "../lib/billing.server";

/**
 * M3.11 — App Pricing welcome/return endpoint.
 * Point each plan's welcome link here (Partner dashboard → plan welcome link).
 * Flow: authenticate (verified shop context) → verify entitlement via Partner
 * API (or Admin mirror when partner token unset) → redirect to dashboard which
 * now renders the freshly-verified plan.
 */
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  await verifiedEntitlementForShop(session.shop);
  return redirect(`/app?shop=${encodeURIComponent(session.shop)}&returned=1`);
};
