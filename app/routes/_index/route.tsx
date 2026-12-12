import type { LoaderFunctionArgs } from "@remix-run/node";
import { redirect } from "@remix-run/node";
import { Form, useLoaderData } from "@remix-run/react";

import {
  authenticateStandaloneAdmin,
  login,
  usableOfflineSession,
} from "../../shopify.server";
import prisma from "../../db.server";

import styles from "./styles.module.css";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const url = new URL(request.url);
  const target = (shop: string) =>
    redirect(`/app?shop=${encodeURIComponent(shop.trim().toLowerCase())}`);

  // 1) Explicit shop param: go straight to the dashboard for that shop and drop
  //    every other OAuth query param (hmac/timestamp/host, and above all the
  //    stale `session=<purged id>` — in standalone mode the SDK takes identity
  //    from the signed session cookie alone and must never inherit that value).
  const shop = url.searchParams.get("shop");
  if (shop) throw target(shop);

  // 2) Returning visitor with a live session cookie: land on their dashboard
  //    instead of the template/marketing page (looked like a login bounce).
  try {
    const { session } = await authenticateStandaloneAdmin(request);
    throw target(session.shop);
  } catch (err) {
    if (err instanceof Response && err.status >= 300 && err.status < 400) {
      throw err; // it's our own redirect — propagate
    }
    // Anything else means "no usable session" — fall through to fallbacks.
  }

  // 3) Loop-breaker: exactly one connected store with a usable offline session
  //    (the admin deep-link often arrives as /?hmac&host&session without a shop
  //    param). Resolves to /app?shop=… which renders deterministically (M2.4).
  const stores = await prisma.store.findMany({ select: { shop: true } });
  if (stores.length === 1 && (await usableOfflineSession(stores[0].shop))) {
    throw target(stores[0].shop);
  }

  return { showForm: Boolean(login) };
};

export default function App() {
  const { showForm } = useLoaderData<typeof loader>();

  return (
    <div className={styles.index}>
      <div className={styles.content}>
        <h1 className={styles.heading}>A short heading about [your app]</h1>
        <p className={styles.text}>
          A tagline about [your app] that describes your value proposition.
        </p>
        {showForm && (
          <Form className={styles.form} method="post" action="/auth/login">
            <label className={styles.label}>
              <span>Shop domain</span>
              <input className={styles.input} type="text" name="shop" />
              <span>e.g: my-shop-domain.myshopify.com</span>
            </label>
            <button className={styles.button} type="submit">
              Log in
            </button>
          </Form>
        )}
        <ul className={styles.list}>
          <li>
            <strong>Product feature</strong>. Some detail about your feature and
            its benefit to your customer.
          </li>
          <li>
            <strong>Product feature</strong>. Some detail about your feature and
            its benefit to your customer.
          </li>
          <li>
            <strong>Product feature</strong>. Some detail about your feature and
            its benefit to your customer.
          </li>
        </ul>
      </div>
    </div>
  );
}
