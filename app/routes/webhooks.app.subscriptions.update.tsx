import type { ActionFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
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
    // Log, don't crash: Shopify retries on 5xx; a malformed payload should
    // still be acknowledged so the queue drains.
    console.error(`[billing-webhook] ${shop}: reduction failed:`, err);
  }

  return json({ ok: true });
};
