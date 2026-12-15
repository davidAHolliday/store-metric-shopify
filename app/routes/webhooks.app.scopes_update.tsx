import type { ActionFunctionArgs } from "@remix-run/node";
import { requestFromTrustedShopifyIp } from "../lib/security.server";
import { authenticate } from "../shopify.server";
import db from "../db.server";

export const action = async ({ request }: ActionFunctionArgs) => {
  // M4.15: enforced IP restrictions (App Store security requirement) —
  // accept webhook intake only from Shopify's published source ranges.
  if (!requestFromTrustedShopifyIp(request)) {
    console.warn(`[security] webhook rejected — source IP not in Shopify ranges`);
    return new Response("Forbidden", { status: 403 });
  }
    const { payload, session, topic, shop } = await authenticate.webhook(request);
    console.log(`Received ${topic} webhook for ${shop}`);

    const current = payload.current as string[];
    if (session) {
        await db.session.update({   
            where: {
                id: session.id
            },
            data: {
                scope: current.toString(),
            },
        });
    }
    return new Response();
};
