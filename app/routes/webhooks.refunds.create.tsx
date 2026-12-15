import type { ActionFunctionArgs } from "@remix-run/node";
import { requestFromTrustedShopifyIp } from "../lib/security.server";
import { authenticate } from "../shopify.server";
import { processRefundWebhook } from "../lib/webhook.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  // M4.15: enforced IP restrictions (App Store security requirement) —
  // accept webhook intake only from Shopify's published source ranges.
  if (!requestFromTrustedShopifyIp(request)) {
    console.warn(`[security] webhook rejected — source IP not in Shopify ranges`);
    return new Response("Forbidden", { status: 403 });
  }
  const { shop, topic, payload, webhookId } = await authenticate.webhook(request);
  return processRefundWebhook({ shop, topic, payload, webhookId });
};
