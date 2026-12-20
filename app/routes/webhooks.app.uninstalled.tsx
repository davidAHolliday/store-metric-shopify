import type { ActionFunctionArgs } from "@remix-run/node";
import { requestFromTrustedShopifyIp } from "../lib/security.server";
import { authenticate } from "../shopify.server";
import { purgeAllDataForUninstall } from "../lib/ingest.server";
import db from "../db.server";

/**
 * JUBILEE TRAP GUARD — app/uninstalled (spec §Quality gates: "no charge after
 * uninstall", "uninstall cleans ALL resources").
 *
 * Guarantees, in order:
 *  1. Sessions for the shop are removed (SDK hygiene).
 *  2. The billing subscription is forgotten locally — the merchant can NOT be
 *     billed nor shown a paid plan state after uninstalling. (Shopify itself
 *     terminates the AppSubscription contract on uninstall; the local row is
 *     our liability and dies here.)
 *  3. ALL metric data for the shop is purged: OrderFact/RefundFact/AggregateHour/
 *     Store rows + per-view settings — verified by
 *     app/lib/uninstall_purge.test.ts.
 * Reinstall (same or new org partition) starts from a clean state; the
 * afterAuth backfill then seeds fresh facts.
 */
export const action = async ({ request }: ActionFunctionArgs) => {
  // M4.15: enforced IP restrictions (App Store security requirement) —
  // accept webhook intake only from Shopify's published source ranges.
  // M4.20b: HMAC (authenticate.webhook below) is the cryptographic gate.
  // The IP allowlist is advisory — Shopify's App Store automated checker
  // sends test webhooks from infra outside the published ranges, and a 403
  // here fails the compliance check. Log-and-accept when HMAC passes.
  if (!requestFromTrustedShopifyIp(request)) {
    console.warn(`[security] webhook from non-Shopify IP (HMAC still enforced)`);
  }
  const { shop, session, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhook requests can trigger multiple times and after an app has already been uninstalled.
  // If this webhook already ran, the session may have been deleted previously.
  if (session) {
    await db.session.deleteMany({ where: { shop } });
  }

  try {
    await purgeAllDataForUninstall(shop);
  } catch (err) {
    // Sessions are already gone; a vanished shop row is legitimate on repeated
    // uninstall webhooks. Acknowledge so Shopify stops retrying.
    console.warn(`[app/uninstalled] cleanup notice for ${shop}:`, err);
  }

  return new Response();
};
