/**
 * Public privacy policy — M4 launch packaging (hosted on the app origin so the
 * Shopify listing "Privacy policy" URL and in-app links point somewhere real).
 *
 * Copy contract (docs/listing_copy.md): HONESTY FIRST — describe exactly what
 * the app stores (order-derived facts/aggregates), where it lives (app's own
 * DB), and that it is deleted on uninstall (purge handled by
 * webhooks.app.uninstalled). No dark patterns, no third-party data sharing.
 */
import type { HeadersFunction } from "@remix-run/node";
import type { MetaFunction } from "@remix-run/node";
import { Card, Page } from "@shopify/polaris";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";

import { LegalShell, LEGAL_LAST_UPDATED } from "../components/legal";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const meta: MetaFunction = () => [
  { title: "Privacy Policy — MultiStore Metrics" },
  { name: "robots", content: "index,follow" },
];

export const headers: HeadersFunction = () => ({
  "Cache-Control": "public, max-age=3600",
});

export default function PrivacyPolicy() {
  return (
    <LegalShell active="privacy">
      <Page title="Privacy Policy">
        <Card padding="500">
          <div className="mm-legal-body">
            <p>
              Last updated: {LEGAL_LAST_UPDATED}. MultiStore Metrics (“the app”) is operated by
              Doctech Holiday Media LLC (“we”, “us”). Contact:{" "}
              <a href="mailto:dochollidaymedia@gmail.com">dochollidaymedia@gmail.com</a>.
            </p>

            <h2>What we collect</h2>
            <ul>
              <li>
                <strong>Order-derived data from connected Shopify stores:</strong> order numbers,
                order timestamps, gross amounts, refund amounts, item counts, currency, and order
                tags — fetched via the Shopify API and pushed by Shopify webhooks
                (<code>orders/create</code>, <code>orders/update</code>, <code>refunds/create</code>)
                for the stores you connect.
              </li>
              <li>
                <strong>Aggregates computed from that data:</strong> daily and hourly rollups
                (orders, units, revenue, refunds) that power your dashboard.
              </li>
              <li>
                <strong>Configuration records:</strong> which stores you connected, your selected
                plan, your saved view preferences (date ranges and tag filters), and the customer
                contact (store admin user identifier, email, name) that Shopify sends us when you
                install or authenticate.
              </li>
            </ul>

            <h2>What we deliberately do NOT collect</h2>
            <ul>
              <li>No customer names, addresses, emails, or phone numbers from your orders.</li>
              <li>No payment or financial instrument details.</li>
              <li>No analytics trackers, advertising pixels, or cookies beyond the single session
                cookie needed to keep you signed in to the app.</li>
              <li>We do not sell or rent any store data. We share it with nobody except Shopify’s
                API infrastructure used to fetch and receive it.</li>
            </ul>

            <h2>Where data is stored and how long</h2>
            <p>
              Everything above lives in the app’s own dedicated database on its hosting server.
              Order facts and aggregates accumulate for as long as you keep the app installed —
              they are never reset by routine operation.
            </p>

            <h2>Deletion on uninstall</h2>
            <p>
              When you remove the app from a store, Shopify notifies us and we permanently delete
              that store’s order facts, refunds, aggregates, settings, and access tokens — within
              24 hours of the uninstall webhook. If you reinstall, the sync starts fresh from your
              store’s history. You can also request deletion sooner by emailing{" "}
              <a href="mailto:dochollidaymedia@gmail.com">dochollidaymedia@gmail.com</a>; we honor
              verifiable requests within 30 days.
            </p>

            <h2>Staff access and security</h2>
            <p>
              Shopify store access tokens are stored encrypted-at-rest-by-hosting-provider, used
              only to sync the metrics you see, and scoped to the read-only order/product scopes
              the app requests (<code>read_orders</code>, <code>read_products</code>). App operators
              may view configuration records solely to debug sync issues you report.
            </p>

            <h2>Your rights</h2>
            <p>
              Because we hold only aggregated order metrics tied to YOUR store, merchants are the
              controllers of their customers’ data and we act purely as a processor. Merchant
              owners may request a copy or deletion of their app data at any time via the email
              above. Mandatory Shopify GDPR/CCPA webhooks (
              <code>customers/data_request</code>, <code>customers/redact</code>,{" "}
              <code>shop/redact</code>) are implemented and honored.
            </p>

            <h2>Changes</h2>
            <p>
              If this policy changes materially we will announce it in-app before it takes effect.
            </p>
          </div>
        </Card>
      </Page>
    </LegalShell>
  );
}
