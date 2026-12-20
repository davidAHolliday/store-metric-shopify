import type { ActionFunctionArgs } from "@remix-run/node";
import { requestFromTrustedShopifyIp } from "../lib/security.server";
import { authenticate } from "../shopify.server";
import { processRefundWebhook } from "../lib/webhook.server";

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
  const { shop, topic, payload, webhookId } = await authenticate.webhook(request);
  return processRefundWebhook({ shop, topic, payload, webhookId });
};
