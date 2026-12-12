import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useFetcher, useLoaderData, useNavigate, useRouteError } from "@remix-run/react";
import {
  Badge,
  Banner,
  Box,
  Button,
  Card,
  InlineStack,
  Layout,
  List,
  Modal,
  Page,
  PageActions,
  Text,
} from "@shopify/polaris";
import { useCallback, useEffect, useMemo, useState } from "react";
import { TitleBar } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { authenticateStandaloneAdmin } from "../shopify.server";
import {
  cancelActiveSubscription,
  effectivePlanForShop,
  getSubscription,
  requestPlanChange,
  syncSubscriptionFromShopify,
} from "../lib/billing.server";
import {
  PLANS,
  PLAN_ORDER,
  planOf,
  rankPlan,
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

  // Self-heal from Shopify whenever we can (webhook-order agnostic; this is
  // also the landing point after the hosted approval page redirect).
  let syncNotice: string | null = null;
  if (session.accessToken) {
    try {
      const { synced, plan } = await syncSubscriptionFromShopify(shop, session.accessToken);
      if (returnedFromApproval) {
        syncNotice = synced
          ? `Billing synced with Shopify — your current plan is ${PLANS[plan].label}.`
          : "Returned from checkout — Shopify does not report an active subscription yet. If you just approved, the webhook usually lands within moments.";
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
          confirmationUrl: sub.confirmationUrl,
          hasPendingCheckout: sub.status === "PENDING",
        }
      : null,
    testCharges: process.env.MM_BILLING_TEST !== "0",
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
// action — intents: request-plan | cancel-subscription
// ---------------------------------------------------------------------------

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  if (!session.accessToken) {
    return json({ ok: false, confirmationUrl: null, message: "Session needs a refresh — reopen the app from your admin and try again." });
  }

  if (intent === "request-plan") {
    const wanted = planOf(String(form.get("plan") ?? ""));
    if (wanted === "FREE") {
      return json({ ok: false, confirmationUrl: null, message: "Downgrading away from a paid plan is done by cancelling the subscription below." });
    }
    try {
      const res = await requestPlanChange(session.shop, session.accessToken, wanted);
      return json({ ok: true, confirmationUrl: res.confirmationUrl, message: res.message });
    } catch (err) {
      return json({ ok: false, confirmationUrl: null, message: friendlyBillingError(err) });
    }
  }

  if (intent === "cancel-subscription") {
    try {
      const res = await cancelActiveSubscription(session.shop, session.accessToken);
      return json({ ok: res.ok, confirmationUrl: null, message: res.message });
    } catch (err) {
      return json({ ok: false, confirmationUrl: null, message: friendlyBillingError(err) });
    }
  }

  return json({ ok: false, confirmationUrl: null, message: "Unknown action." });
};

function friendlyBillingError(err: unknown): string {
  const raw = err instanceof Error ? err.message : "";
  if (/APPROVAL_PENDING|already.*pending/i.test(raw))
    return "There is already a plan change waiting for your approval — finish or dismiss it on Shopify's payment page first.";
  if (/401|UNAUTHENTICATED/i.test(raw))
    return "Access token needs refreshing — reopen the app from your Shopify admin Home once, then retry.";
  return raw ? `Shopify said: ${raw.slice(0, 180)}` : "Billing request failed — try again in a moment.";
}

// ---------------------------------------------------------------------------
// UI — every plan change is TWO explicit merchant steps: in-app confirmation
// modal, then Shopify's own hosted approval page. No dark patterns anywhere:
// plain wording, dismissible notices, no countdown pressure, no data threats.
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
    confirmationUrl: string | null;
    hasPendingCheckout: boolean;
  } | null;
  testCharges: boolean;
  embedded: boolean;
  syncNotice: string | null;
  billingStatusNote: string | null;
}

interface ActionResult {
  ok: boolean;
  confirmationUrl: string | null;
  message: string | null;
}

export default function Billing() {
  const data = useLoaderData<BillingData>();
  const navigate = useNavigate();
  const fetcher = useFetcher<ActionResult>();
  const [confirmPlan, setConfirmPlan] = useState<PlanKeyName | null>(null);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const busy = fetcher.state !== "idle";

  const resultMessage = fetcher.data?.message ?? null;
  const resultOk = fetcher.data?.ok ?? false;

  useEffect(() => {
    if (!fetcher.data?.confirmationUrl) return;
    if (data.embedded) {
      // Embedded: AppBridge requires breaking out of the iframe.
      window.open(fetcher.data.confirmationUrl, "_top");
    } else {
      window.location.href = fetcher.data.confirmationUrl;
    }
  }, [fetcher.data, data.embedded]);

  const closeModals = useCallback(() => {
    setConfirmPlan(null);
    setConfirmCancel(false);
  }, []);

  const chosenPlan = useMemo(
    () => (confirmPlan ? data.plans.find((p) => p.key === confirmPlan) ?? null : null),
    [confirmPlan, data.plans],
  );

  const orderedPlans = useMemo(
    () => [...data.plans].sort((a, b) => Number(b.key !== "FREE") - Number(a.key !== "FREE")),
    [data.plans],
  );

  const onChangeRequest = (plan: PlanKeyName) => {
    setConfirmPlan(plan);
  };

  return (
    <Page>
      <TitleBar title="Plan & billing" />
      <Layout>
        {data.syncNotice ? (
          <Layout.Section>
            <Banner tone={resultOk || data.syncNotice.startsWith("Billing synced") ? "success" : "info"} onDismiss={() => navigate(".", { replace: true })}>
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
                {data.testCharges
                  ? "Billing is running in Shopify TEST mode (unpublished app) — approvals cost nothing."
                  : "Live billing — charges appear on your Shopify invoice."}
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
                        onClick={() => onChangeRequest(plan.key as PlanName)}
                        disabled={busy}
                      >
                        {rankPlan(plan.key as PlanName) > rankPlan(data.effectivePlan)
                          ? `Upgrade to ${plan.label}`
                          : `Switch down to ${plan.label}`}
                        …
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

        {data.current && data.effectivePlan !== "FREE" ? (
          <Layout.Section>
            <Card>
              <InlineStack align="space-between" blockAlign="center" wrap>
                <Text as="p" variant="bodyMd">
                  Don&apos;t need the paid features any more? Cancelling keeps your data —
                  everything stays readable on Free, nothing is deleted.
                </Text>
                <Button tone="critical" variant="secondary" onClick={() => setConfirmCancel(true)} disabled={busy}>
                  Cancel subscription…
                </Button>
              </InlineStack>
            </Card>
          </Layout.Section>
        ) : null}

        {resultMessage ? (
          <Layout.Section>
            <Banner tone={resultOk ? "success" : "warning"} title={resultMessage} onDismiss={undefined} />
          </Layout.Section>
        ) : null}

        <Layout.Section>
          <Card padding="300">
            <Text as="p" variant="bodySm" tone="subdued">
              Questions before you change plans? App support replies within 48 h — “Get support” on
              the app listing page.
            </Text>
          </Card>
        </Layout.Section>
      </Layout>

      <PageActions secondaryActions={[{ content: "Back to dashboard", url: "/app" }]} />

      {/* In-app confirmation step 1/2 */}
      <Modal
        open={Boolean(confirmPlan)}
        onClose={closeModals}
        title={chosenPlan ? `Switch to ${chosenPlan.label}?` : ""}
        primaryAction={{
          content: "Continue to approval page",
          onAction: () => {
            if (confirmPlan) {
              fetcher.submit(
                { intent: "request-plan", plan: confirmPlan },
                { method: "post" },
              );
            }
            closeModals();
          },
        }}
        secondaryActions={[{ content: "Not now", onAction: closeModals }]}
      >
        <Modal.Section>
          {chosenPlan ? (
            <>
              <Text as="p" variant="bodyMd">
                {chosenPlan.priceMonthly > 0
                  ? `${chosenPlan.label} costs $${chosenPlan.priceMonthly.toFixed(2)} per month, charged by Shopify.${chosenPlan.trialDays > 0 ? ` Your first ${chosenPlan.trialDays} days are free.` : ""}`
                  : ""}
              </Text>
              <Box paddingBlockStart="200">
                <List>
                  {chosenPlan.features.map((f) => (
                    <List.Item key={f}>{f}</List.Item>
                  ))}
                </List>
              </Box>
              <Box paddingBlockStart="200">
                <Text as="p" variant="bodySm" tone="subdued">
                  Next you&apos;ll land on Shopify&apos;s own approval page. You can cancel any time —
                  access simply continues to the end of the paid period.
                </Text>
              </Box>
            </>
          ) : null}
        </Modal.Section>
      </Modal>

      {/* In-app confirmation step 1/2 — cancellation */}
      <Modal
        open={confirmCancel}
        onClose={() => setConfirmCancel(false)}
        title="Cancel the paid subscription?"
        primaryAction={{
          content: "Yes, cancel subscription",
          onAction: () => {
            fetcher.submit({ intent: "cancel-subscription" }, { method: "post" });
            setConfirmCancel(false);
          },
        }}
        secondaryActions={[{ content: "Keep subscription", onAction: () => setConfirmCancel(false) }]}
      >
        <Modal.Section>
          <List>
            <List.Item>You keep every connected store and all metric history — nothing is deleted.</List.Item>
            <List.Item>Access continues until the end of the period you already paid for.</List.Item>
            <List.Item>Afterwards the app runs on Free (1 store, 30-day history) and data stays readable; extras become hidden, not gone.</List.Item>
            <List.Item>No cancellation fee; re-subscribing restores every extra instantly.</List.Item>
          </List>
        </Modal.Section>
      </Modal>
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
