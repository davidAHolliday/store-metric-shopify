import type { HeadersFunction, LoaderFunctionArgs } from "@remix-run/node";
import { Link, Outlet, useLoaderData, useRouteError } from "@remix-run/react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { AppProvider } from "@shopify/shopify-app-remix/react";
import { NavMenu } from "@shopify/app-bridge-react";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";

import { authenticateStandaloneAdmin } from "../shopify.server";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  // M2.4: loop-breaker wrapper — falls back to the stored offline session when
  // the browser has no usable shopify_app_session cookie (standalone mode).
  await authenticateStandaloneAdmin(request);

  // Standalone (unembedded) mode while the app runs outside the admin iframe:
  // AppProvider's embedded bridge bounces standalone loads back to admin,
  // causing the /auth -> exit-iframe loop observed 2026-12-12. Re-add
  // isEmbeddedApp when the embedded strategy returns at M3.
  const isEmbeddedApp = process.env.MM_EMBEDDED === "1";

  return {
    apiKey: process.env.SHOPIFY_MM_CLIENT_ID || process.env.SHOPIFY_API_KEY || "",
    isEmbeddedApp,
  };
};

export default function App() {
  const { apiKey, isEmbeddedApp } = useLoaderData<typeof loader>();

  return (
    <AppProvider isEmbeddedApp={isEmbeddedApp} apiKey={apiKey}>
      <NavMenu>
        <Link to="/app" rel="home">
          Dashboard
        </Link>
        <Link to="/app/stores">Connected stores</Link>
      </NavMenu>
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
