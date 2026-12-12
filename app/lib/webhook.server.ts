/**
 * Shared webhook-route plumbing: HMAC verification happens inside
 * authenticate.webhook (which CONSUMES the request body and returns the parsed
 * payload); this layer adds idempotency (dedupe on the X-Shopify-Webhook-Id
 * header) and delegates to the ingest layer.
 */
import {
  handleOrderWebhook,
  handleRefundWebhook,
  recordWebhookReceipt,
  type RestOrder,
} from "./ingest.server";

interface WebhookCtx {
  shop: string;
  topic: string;
  webhookId?: string;
  payload: unknown;
}

export async function processOrderWebhook(ctx: WebhookCtx) {
  try {
    await handleOrderWebhook(ctx.shop, ctx.payload as RestOrder);
  } catch (err) {
    // Return 5xx WITHOUT recording the receipt so Shopify retries with the same
    // webhook id (processing is idempotent, retries are safe).
    console.error(`[${ctx.topic}] ingest FAILED for ${ctx.shop}`, err);
    return new Response(JSON.stringify({ ok: false, error: "ingest_failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (ctx.webhookId) await recordWebhookReceipt(ctx.webhookId, ctx.topic);
  return new Response(null, { status: 200 });
}

export async function processRefundWebhook(ctx: WebhookCtx) {
  try {
    await handleRefundWebhook(ctx.shop, ctx.payload as Record<string, unknown>);
  } catch (err) {
    console.error(`[${ctx.topic}] ingest FAILED for ${ctx.shop}`, err);
    return new Response(JSON.stringify({ ok: false, error: "ingest_failed" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }

  if (ctx.webhookId) await recordWebhookReceipt(ctx.webhookId, ctx.topic);
  return new Response(null, { status: 200 });
}
