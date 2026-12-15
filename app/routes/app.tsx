import type { HeadersFunction, LoaderFunctionArgs } from "@remix-run/node";
import { Link, Outlet, useLoaderData, useRevalidator, useRouteError } from "@remix-run/react";
import { useEffect } from "react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { AppProvider } from "@shopify/shopify-app-remix/react";
import { NavMenu } from "@shopify/app-bridge-react";

const ACCENT_BLUE = "#2e74e9";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";

import { authenticateStandaloneAdmin } from "../shopify.server";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  // M2.4: loop-breaker wrapper — falls back to the stored offline session when
  // the browser has no usable shopify_app_session cookie (standalone mode).
  const { session } = await authenticateStandaloneAdmin(request);

  // Standalone (unembedded) mode while the app runs outside the admin iframe:
  // AppProvider's embedded bridge bounces standalone loads back to admin,
  // causing the /auth -> exit-iframe loop observed 2026-12-12. Re-add
  // isEmbeddedApp when the embedded strategy returns at M3.
  const isEmbeddedApp = process.env.MM_EMBEDDED === "1";

  return {
    apiKey: process.env.SHOPIFY_MM_CLIENT_ID || process.env.SHOPIFY_API_KEY || "",
    isEmbeddedApp,
    shop: session.shop,
  };
};

export default function App() {
  const { apiKey, isEmbeddedApp, shop } = useLoaderData<typeof loader>();
  const revalidator = useRevalidator();
  // Plan/billing changes elsewhere (hosted picker, webhook) should appear the
  // moment the merchant returns to this tab — revalidate on focus, 60s idle cap.
  useEffect(() => {
    const onFocus = () => revalidator.revalidate();
    window.addEventListener("focus", onFocus);
    const iv = setInterval(onFocus, 60_000);
    return () => { window.removeEventListener("focus", onFocus); clearInterval(iv); };
  }, [revalidator]);
  // M3.6: every internal link carries ?shop= — standalone sessions are
  // cookie-based (last-write-wins), so bare links silently load whichever
  // store OAuth'd last. Deterministic navigation ends the cross-store bleed.
  const q = `?shop=${encodeURIComponent(shop)}`;

  return (
    <AppProvider isEmbeddedApp={isEmbeddedApp} apiKey={apiKey}>
      {/* M4.15b: standalone fallback — <ui-nav-menu> renders unstyled custom
          elements, collapsing nav links into a run-on line. Give the anchors
          real spacing in both modes (embedded chrome ignores this harmlessly). */}
      <style>{`
        ui-nav-menu { display: flex; flex-wrap: wrap; gap: 20px; padding: 12px 24px; }
        ui-nav-menu a { margin-right: 8px; white-space: nowrap; }
      `}</style>
      <NavMenu>
        <Link to={`/app${q}`} rel="home">
          Dashboard
        </Link>
        <Link to={`/app/stores${q}`}>Connected stores</Link>
        <Link to={`/app/widget${q}`}>Sales widget</Link>
        <Link to={`/app/billing${q}`}>Plan & billing</Link>
      </NavMenu>
      {/* M3.6: active-context banner — makes cross-store switches visible */}
      <div style={{
        background: "#eaf3ff", borderBottom: "1px solid #c5dcff",
        padding: "8px 24px", fontSize: "14px", color: "#1f2b3f",
      }}>
        <span style={{opacity:0.75}}>Active store:</span> <strong>{shop}</strong>
        {" — "}
        <Link to={`/app/stores${q}`} style={{ color: ACCENT_BLUE, textDecoration:"underline" }}>
          switch or connect stores
        </Link>
      </div>
      <Outlet />
    </AppProvider>
  );
}

// Shopify needs Remix to catch some thrown responses, so that their headers are included in the response.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}

export const headers: HeadersFunction = (headersArgs) => {
  return boundary.headers(headersArgs);
};
