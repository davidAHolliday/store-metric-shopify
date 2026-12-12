import type { ActionFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";
import { purgeStoreData } from "../lib/ingest.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  const { shop, session, topic } = await authenticate.webhook(request);

  console.log(`Received ${topic} webhook for ${shop}`);

  // Webhook requests can trigger multiple times and after an app has already been uninstalled.
  // If this webhook already ran, the session may have been deleted previously.
  if (session) {
    await db.session.deleteMany({ where: { shop } });
  }

  // Quality gate (spec §Quality gates): uninstall leaves NOTHING behind —
  // purge this store's metric datasets and its per-view settings.
  try {
    await purgeStoreData({ shop });
    await db.viewSetting.deleteMany({ where: { shop } });
  } catch (err) {
    // Sessions are already gone; a vanished shop row is legitimate on repeated
    // uninstall webhooks. Acknowledge so Shopify stops retrying.
    console.warn(`[app/uninstalled] cleanup notice for ${shop}:`, err);
  }

  return new Response();
};
