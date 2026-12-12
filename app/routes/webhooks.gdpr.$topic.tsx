import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { purgeStoreData } from "../lib/ingest.server";
import prisma from "../db.server";

/**
 * GDPR compliance webhooks (mandatory for App Store distribution):
 *   customers/data_request → acknowledge with a stored-facts count.
 *   customers/redact       → acknowledge (facts store no customer PII).
 *   shop/redact            → purge this shop's metric datasets.
 */
export const action = async ({ request, params }: ActionFunctionArgs) => {
  const { shop, topic } = await authenticate.webhook(request);
  const gdprTopic = String(params.topic ?? topic);

  try {
    if (gdprTopic.endsWith("data_request")) {
      const store = await prisma.store.findUnique({ where: { shop } });
      const factCount = store
        ? await prisma.orderFact.count({ where: { storeId: store.id } })
        : 0;
      console.log(`[gdpr/data_request] shop=${shop} facts=${factCount}`);
      return new Response(JSON.stringify({ ok: true, factCount }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }

    if (gdprTopic === "shop_redact" || gdprTopic === "shop/redact") {
      await purgeStoreData({ shop });
      return new Response(null, { status: 200 });
    }

    // customers/redact: our facts carry no customer identifiers (order ids +
    // totals + tags only), so nothing targeted to delete — acknowledge.
    return new Response(null, { status: 200 });
  } catch (err) {
    console.error(`[gdpr:${gdprTopic}] FAILED for ${shop}`, err);
    return new Response(JSON.stringify({ ok: false }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
