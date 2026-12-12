/**
 * Public terms of service — M4 launch packaging. Plain-language, honest:
 * month-to-month Shopify-managed billing, refund policy, warranty/limits
 * sized for a small ISV. Companion to /privacy (shared shell).
 */
import type { HeadersFunction } from "@remix-run/node";
import type { MetaFunction } from "@remix-run/node";
import { Card, Page } from "@shopify/polaris";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";

import { LegalShell, LEGAL_LAST_UPDATED } from "../components/legal";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const meta: MetaFunction = () => [
  { title: "Terms of Service — MultiStore Metrics" },
  { name: "robots", content: "index,follow" },
];

export const headers: HeadersFunction = () => ({
  "Cache-Control": "public, max-age=3600",
});

export default function Terms() {
  return (
    <LegalShell active="terms">
      <Page title="Terms of Service">
        <Card padding="500">
          <div className="mm-legal-body">
            <p>
              Last updated: {LEGAL_LAST_UPDATED}. These terms govern your use of MultiStore
              Metrics (“the app”), sold through the Shopify App Store and operated by Doctech
              Holiday Media LLC. Contact:{" "}
              <a href="mailto:dochollidaymedia@gmail.com">dochollidaymedia@gmail.com</a>.
            </p>

            <h2>The service</h2>
            <p>
              The app consolidates order metrics across multiple Shopify stores that you connect.
              Numbers are derived from your stores’ own order data via Shopify’s API and webhooks.
              Totals are advisory reporting figures — your Shopify admin and accounting systems
              remain the books of record. We don’t guarantee the figures match any particular
              statutory definition of “revenue”.
            </p>

            <h2>Billing</h2>
            <ul>
              <li>All charges are billed by Shopify through your Shopify bill at the price
                shown at signup (Free, Pro monthly, Scale monthly).</li>
              <li>Subscriptions are month-to-month; cancel anytime from the app’s Plan &amp;
                billing page. Access continues to the end of the paid period; after that you drop
                to the Free plan. Your historical data is preserved and not deleted when you
                downgrade.</li>
              <li>Pro includes a 14-day free trial (once per store). Annual billing, if later
                offered, follows Shopify’s standard terms.</li>
              <li>Refunds: billed by Shopify — refund disputes go through Shopify App Store
                billing channels; we will cooperate and, where Shopify permits, issue goodwill
                credits. Email us first and we’ll try to make it right.</li>
            </ul>

            <h2>Your responsibilities</h2>
            <ul>
              <li>You must have authority over any Shopify store you connect.</li>
              <li>Keep your store admin accounts in good standing; access tokens the app holds
                are invalidated when you disconnect or uninstall.</li>
              <li>Don’t scrape, resell, or expose the app’s public widget endpoints in violation
                of rate limits, and don’t use the app to infringe others’ rights.</li>
            </ul>

            <h2>Data handling</h2>
            <p>
              Described fully in our <a href="/privacy">Privacy Policy</a>. Short version: order
              metrics in, metrics out; no customer PII, no third-party sharing, deleted within
              24&nbsp;hours of uninstall.
            </p>

            <h2>Availability and support</h2>
            <p>
              We target continuous availability but provide the app “as is”. Planned maintenance
              is announced in-app. Support: use “Get support” on the app listing page or email{" "}
              <a href="mailto:dochollidaymedia@gmail.com">dochollidaymedia@gmail.com</a>; we
              reply within 48&nbsp;hours on business days.
            </p>

            <h2>Liability</h2>
            <p>
              To the maximum extent permitted by law, our aggregate liability arising from the app
              is limited to the fees you paid us in the 3 months before the claim. We are not
              liable for indirect or consequential damages, or for decisions made on the basis of
              reported metrics.
            </p>

            <h2>Termination</h2>
            <p>
              You may stop using the app at any time (uninstall deletes your data; see Privacy
              Policy). We may suspend accounts for abuse (payment fraud, hostile traffic,
              attempted disruption of other tenants) with notice where practicable.
            </p>

            <h2>Changes and governing law</h2>
            <p>
              Material changes to these terms will be announced in-app at least 14 days before
              taking effect. Continued use after that constitutes acceptance. These terms are
              governed by the laws of the State of Wyoming, USA, excluding conflict-of-law
              rules.
            </p>
          </div>
        </Card>
      </Page>
    </LegalShell>
  );
}
