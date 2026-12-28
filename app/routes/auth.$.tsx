import type { LoaderFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  console.log(`[auth-hop] ${request.method} ${new URL(request.url).pathname}${new URL(request.url).search} | cookie: ${(request.headers.get("cookie")||"none").slice(0,80)} | UA: ${(request.headers.get("user-agent")||"").slice(0,40)}`);
  try {
    await authenticate.admin(request);
    console.log("[auth-hop] authenticate.admin RETURNED (session valid, embedded render)");
  } catch (e: any) {
    console.log(`[auth-hop] authenticate.admin THREW: ${e instanceof Response ? `Response ${e.status} -> ${e.headers.get("location") || e.headers.get("X-Shopify-API-Request-Failure-Reauthorize-Url")}` : (e?.message || e).toString().slice(0,150)}`);
    throw e;
  }

  return null;
};
