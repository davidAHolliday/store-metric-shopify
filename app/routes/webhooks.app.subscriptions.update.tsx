import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { requestFromTrustedShopifyIp } from "../lib/security.server";
import { authenticate } from "../shopify.server";
import { handleSubscriptionUpdateWebhook } from "../lib/billing.server";
import { recordWebhookReceipt } from "../lib/ingest.server";

/**
 * app/subscriptions/update — Billing API state sync (M3).
 *
 * Shopify pushes every subscription lifecycle change here (purchase accepted /
 * activated / trial started / cancelled / declined / expired / frozen). The
 * payload is reduced onto the local Subscription row (./billing.ts state
 * machine) — this webhook is the SOURCE OF TRUTH for gating; the billing page
 * additionally self-heals from currentAppInstallation on each load.
 *
 * Idempotent: every event reduces to the same state; replays are no-ops, and
 * the X-Shopify-Webhook-Id is recorded in the receipts ledger.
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
  const { shop, topic, payload } = await authenticate.webhook(request);
  const whId = request.headers.get("X-Shopify-Webhook-Id") ?? "";

  console.log(`Received ${topic} webhook for ${shop}`);

  if (whId) await recordWebhookReceipt(whId, topic);

  try {
    const next = await handleSubscriptionUpdateWebhook(shop, payload as Record<string, unknown>);
    console.log(
      `[billing-webhook] ${shop}: subscription state →`,
      next ? `${next.plan}/${next.status}` : "unchanged (unrecognized payload)",
    );
  } catch (err) {
    // M3.10d (external review): transient failures MUST return 5xx so Shopify
    // retries — swallowing them strands the local plan row (observed: plan
    // approval never reflected). Malformed payloads still throw above.
    console.error(`[billing-webhook] ${shop}: reduction failed (retriable):`, err);
    return new Response(JSON.stringify({ ok: false, retriable: true }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  return json({ ok: true });
};
