import type { LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useLoaderData, useNavigate, useRouteError } from "@remix-run/react";
import {
  Badge,
  Banner,
  Box,
  Button,
  Card,
  InlineStack,
  Layout,
  List,
  Page,
  PageActions,
  Text,
} from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { authenticateStandaloneAdmin } from "../shopify.server";
import {
  effectivePlanForShop,
  getSubscription,
  syncSubscriptionFromShopify,
} from "../lib/billing.server";
import {
  PLANS,
  PLAN_ORDER,
  planOf,
  rankPlan,
  hostedPlanPickerUrl,
  type PlanName,
} from "../lib/billing";

type PlanKeyName = PlanName;

interface PlanCardInfo {
  key: string;
  label: string;
  priceMonthly: number;
  blurb: string;
  trialDays: number;
  features: string[];
}

function planFeatureLines(key: PlanKeyName): string[] {
  const caps = PLANS[key].caps;
  const stores = `Up to ${caps.maxStores} connected store${caps.maxStores === 1 ? "" : "s"}`;
  const history = caps.historyDays === null ? "Unlimited history" : `${caps.historyDays}-day history`;
  return [
    stores,
    history,
    caps.tagFilters ? "Tag include/exclude filters" : "Standard cards (no tag filters)",
    caps.csvExport ? "CSV export (orders + aggregates)" : "No CSV export",
    caps.widgetWhitelabel ? "White-labelable sales widget" : null,
    caps.emailDigest ? "Email digest" : null,
  ].filter((s): s is string => s !== null);
}

// ---------------------------------------------------------------------------
// loader
// ---------------------------------------------------------------------------

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const shop = session.shop;
  const url = new URL(request.url);
  const returnedFromApproval = url.searchParams.get("returned") === "1";

  // Self-heal from Shopify whenever we can (webhook-order agnostic; this also
  // catches the redirect back from Shopify's hosted plan-selection page).
  let syncNotice: string | null = null;
  if (session.accessToken) {
    try {
      const { synced, plan } = await syncSubscriptionFromShopify(shop, session.accessToken);
      if (returnedFromApproval) {
        syncNotice = synced
          ? `Billing synced with Shopify — your current plan is ${PLANS[plan].label}.`
          : "Returned from Shopify's plan page — Shopify does not report an active subscription yet. If you just approved, the webhook usually lands within moments.";
      }
    } catch {
      // tolerate API hiccups; webhook remains authoritative on next hop
    }
  }

  const sub = await getSubscription(shop);
  const effPlan = await effectivePlanForShop(shop);

  const plans: PlanCardInfo[] = PLAN_ORDER.map((key) => ({
    key,
    label: PLANS[key].label,
    priceMonthly: PLANS[key].priceMonthly,
    blurb: PLANS[key].blurb,
    trialDays: PLANS[key].trialDays,
    features: planFeatureLines(key),
  }));

  return json({
    shop,
    plans,
    effectivePlan: effPlan,
    current: sub
      ? {
          plan: planOf(sub.plan),
          status: sub.status,
          trialEndsAt: sub.trialEndsAt,
          currentPeriodEnd: sub.currentPeriodEnd,
          hasPendingCheckout: sub.status === "PENDING",
        }
      : null,
    // M3.2 (App Pricing model): every plan change — upgrade, downgrade,
    // cancel-by-switching-to-Free — happens on Shopify's hosted plan
    // selection page inside the admin. Link-outs only; no Billing API calls.
    planPickerUrl: hostedPlanPickerUrl(shop),
    embedded: process.env.MM_EMBEDDED === "1",
    syncNotice,
    billingStatusNote: sub ? billingNoteFor(sub.status, sub.trialEndsAt, sub.currentPeriodEnd) : null,
  });
};

function billingNoteFor(
  status: string,
  trialEndsAt: string | null,
  currentPeriodEnd: string | null,
): string | null {
  switch (status) {
    case "TRIAL":
      return trialEndsAt
        ? `Free trial running — full Pro features until ${trialEndsAt.slice(0, 10)}. After that the app returns to Free unless you subscribe; your data is never touched either way.`
        : "Free trial running.";
    case "PENDING":
      return "A plan change is awaiting your approval on Shopify's payment page. Your current plan stays active until you approve.";
    case "CANCEL_PENDING":
      return currentPeriodEnd
        ? `Cancelled — you keep full access until ${currentPeriodEnd.slice(0, 10)} (end of the paid period), then Free. Connected stores and history are preserved, just capped by the Free plan.`
        : "Cancelled — access continues to the end of the paid period.";
    case "FROZEN":
      return "A payment issue froze this subscription — fix the payment method in your Shopify admin and everything resumes automatically.";
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// UI — M3.2: plan cards are informational; every plan change is performed by
// the MERCHANT on Shopify's own hosted "Select a plan" page in the admin
// (App Pricing model — the Billing API is unavailable to this app). No dark
// patterns anywhere: plain wording, honest timelines, data-preservation
// promises, no countdown pressure, no data threats.
// ---------------------------------------------------------------------------

interface BillingData {
  shop: string;
  plans: PlanCardInfo[];
  effectivePlan: PlanKeyName;
  current: {
    plan: PlanKeyName;
    status: string;
    trialEndsAt: string | null;
    currentPeriodEnd: string | null;
    hasPendingCheckout: boolean;
  } | null;
  planPickerUrl: string;
  embedded: boolean;
  syncNotice: string | null;
  billingStatusNote: string | null;
}

export default function Billing() {
  const data = useLoaderData<BillingData>();
  const shop = data.shop;
  const navigate = useNavigate();

  // Shopify's plan page lives in the admin, outside this app's frame.
  // "_top" navigates out of the iframe when embedded, and is a no-op
  // alias of "_self" when the app runs standalone (MM_EMBEDDED=0).
  const goToPlanPicker = () => window.open(data.planPickerUrl, "_top");

  const orderedPlans = [...data.plans].sort(
    (a, b) => Number(b.key !== "FREE") - Number(a.key !== "FREE"),
  );

  return (
    <Page>
      <TitleBar title="Plan & billing" />
      <Layout>
        {data.syncNotice ? (
          <Layout.Section>
            <Banner
              tone={data.syncNotice.startsWith("Billing synced") ? "success" : "info"}
              onDismiss={() => navigate(".", { replace: true })}
            >
              {data.syncNotice}
            </Banner>
          </Layout.Section>
        ) : null}

        {data.billingStatusNote ? (
          <Layout.Section>
            <Banner tone="info" title="Current billing status" onDismiss={undefined}>
              {data.billingStatusNote}
            </Banner>
          </Layout.Section>
        ) : null}

        <Layout.Section>
          <Card>
            <InlineStack align="space-between" blockAlign="center" wrap>
              <Text as="h2" variant="headingLg">
                {`Current plan: ${PLANS[data.effectivePlan].label}`}
              </Text>
              <Badge
                tone={
                  data.current?.status === "ACTIVE" || data.effectivePlan !== "FREE"
                    ? "success"
                    : data.current?.status === "PENDING"
                      ? "attention"
                      : "info"
                }
              >
                {statusLabel(data)}
              </Badge>
            </InlineStack>
            <Box paddingBlockStart="200">
              <Text as="p" variant="bodyMd" tone="subdued">
                This app bills through Shopify App Pricing: Shopify hosts the plan selection,
                trials, proration and invoicing. Plan changes are made by you on Shopify&apos;s
                own billing page — your current plan stays active until you confirm a change
                there, and your data is never deleted when you change plans.
              </Text>
            </Box>
          </Card>
        </Layout.Section>

        <Layout.Section>
          <InlineStack gap="400" align="start" wrap>
            {orderedPlans.map((plan) => {
              const isCurrent = plan.key === data.effectivePlan;
              return (
                <Box key={plan.key} minWidth="300px" width="300px">
                  <Card roundedAbove="sm">
                    <Text as="h3" variant="headingMd">{plan.label}</Text>
                    <Text as="p" variant="bodySm" tone="subdued">
                      {plan.priceMonthly > 0 ? `$${plan.priceMonthly.toFixed(2)}/month` : "No charge"}
                    </Text>
                    <Box paddingBlock="200">
                      <List>
                        {plan.features.map((f) => (
                          <List.Item key={f}>{f}</List.Item>
                        ))}
                      </List>
                    </Box>
                    {isCurrent ? (
                      <Badge tone="success">Your plan</Badge>
                    ) : plan.key === "FREE" ? null : (
                      <Button
                        variant={rankPlan(plan.key as PlanName) > rankPlan(data.effectivePlan) ? "primary" : "secondary"}
                        onClick={goToPlanPicker}
                      >
                        {rankPlan(plan.key as PlanName) > rankPlan(data.effectivePlan)
                          ? `Upgrade to ${plan.label}`
                          : `Switch down to ${plan.label}`}
                        {" — on Shopify"}
                      </Button>
                    )}
                    {plan.blurb ? (
                      <Box paddingBlockStart="200">
                        <Text as="p" variant="bodySm" tone="subdued">{plan.blurb}</Text>
                      </Box>
                    ) : null}
                  </Card>
                </Box>
              );
            })}
          </InlineStack>
        </Layout.Section>

        {data.effectivePlan !== "FREE" ? (
          <Layout.Section>
            <Card>
              <InlineStack align="space-between" blockAlign="center" wrap>
                <Box maxWidth="520px">
                  <Text as="p" variant="bodyMd">
                    Don&apos;t need the paid features any more? On Shopify&apos;s plan page,
                    select the <strong>Free</strong> plan to cancel: it takes effect at the end
                    of the period you already paid for.
                  </Text>
                  <Box paddingBlockStart="200">
                    <Text as="p" variant="bodySm" tone="subdued">
                      Every connected store and all metric history stay readable on Free —
                      extras pause, nothing is deleted, and re-subscribing restores them instantly.
                    </Text>
                  </Box>
                </Box>
                <Button tone="critical" variant="secondary" onClick={goToPlanPicker}>
                  Cancel on Shopify…
                </Button>
              </InlineStack>
            </Card>
          </Layout.Section>
        ) : null}

        <Layout.Section>
          <Card padding="300">
            <Text as="p" variant="bodySm" tone="subdued">
              Questions before you change plans? App support replies within 48 h — “Get support” on
              the app listing page. See also{" "}
              <a href="/privacy" target="_blank" rel="noreferrer">Privacy Policy</a> and{" "}
              <a href="/terms" target="_blank" rel="noreferrer">Terms of Service</a>.
            </Text>
          </Card>
        </Layout.Section>
      </Layout>

      <PageActions
        secondaryActions={[
          {
            content: "Back to dashboard",
            url: `/app?shop=${encodeURIComponent(shop)}&returned=1`,
          },
        ]}
      />
    </Page>
  );
}

function statusLabel(data: BillingData): string {
  const st = data.current?.status;
  if (!st) return "FREE";
  switch (st) {
    case "TRIAL": return "Trial";
    case "ACTIVE": return "Active";
    case "PENDING": return "Awaiting approval";
    case "CANCEL_PENDING": return "Cancelled — grace until period end";
    case "FROZEN": return "Payment issue";
    default: return st;
  }
}

// Shopify needs Remix to catch thrown responses so their headers are included.
export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
