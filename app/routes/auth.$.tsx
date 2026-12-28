import type { LoaderFunctionArgs } from "@remix-run/node";
import { authenticate } from "../shopify.server";

// A6: safe metadata only — method, path, parameter-presence booleans, outcome.
// No cookie values, tokens, full URLs with query strings, or Location headers.
export const loader = async ({ request }: LoaderFunctionArgs) => {
  const u = new URL(request.url);
  console.info("[auth-hop]", {
    method: request.method,
    path: u.pathname,
    hasShop: u.searchParams.has("shop"),
    hasHost: u.searchParams.has("host"),
    hasIdToken: u.searchParams.has("id_token"),
    embedded: u.searchParams.get("embedded") === "1",
    hasCookie: request.headers.has("cookie"),
  });
  try {
    await authenticate.admin(request);
    console.info("[auth-hop] authenticate.admin returned (session valid, embedded render)");
  } catch (e: any) {
    console.info("[auth-hop] authenticate.admin threw:", {
      kind: e instanceof Response ? "Response" : "Error",
      status: e instanceof Response ? e.status : undefined,
    });
    throw e;
  }

  return null;
};
