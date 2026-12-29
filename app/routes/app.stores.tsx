import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useFetcher, useLoaderData, useRouteError } from "@remix-run/react";
import {
  Badge,
  Banner,
  Button,
  Card,
  InlineStack,
  Layout,
  List,
  Page,
  PageActions,
  Text,
  TextField,
} from "@shopify/polaris";
import { useState } from "react";
import { TitleBar } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { authenticateStandaloneAdmin } from "../shopify.server";
import { purgeStoreData } from "../lib/ingest.server";
import { requireAuthorizedStore } from "../lib/auth.server";
import { createConnectionInvite } from "../lib/connect.server";
import { formatRelative } from "../lib/format";
import { gateConnectStore } from "../lib/billing";
import {
  countScopedStores,
  effectivePlanForShop,
  listScopedStores,
} from "../lib/billing.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const stores = await listScopedStores(session);
  return json({
    currentShop: session.shop,
    stores: stores.map((s) => ({
      id: s.id,
      shop: s.shop,
      displayName: s.displayName,
      lastSyncedAt: s.lastSyncedAt?.toISOString() ?? null,
      lastReconciledAt: s.lastReconciledAt?.toISOString() ?? null,
      driftFlag: s.driftFlag,
    })),
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const form = await request.formData();
  const intent = String(form.get("intent") ?? "");

  if (intent === "connect-store") {
    const domain = String(form.get("shop") ?? "").trim().toLowerCase();

    // M3 plan gate (new connections only — existing stores/grace unaffected).
    const connected = await countScopedStores(session);
    const gate = gateConnectStore(connected, await effectivePlanForShop(session.shop));
    if (!gate.allowed) {
      return json({ ok: false, message: gate.reason });
    }

    // B2: a pending connection is an INVITE, not a Store row. No metrics,
    // sessions or billing data are reserved for an arbitrary submitted
    // domain; membership is only created when the target store confirms in
    // its own authenticated session (see app.connect.confirm.tsx).
    const result = await createConnectionInvite(session, domain);
    if (!result.ok) {
      return json({ ok: false, message: result.message });
    }
    return json({
      ok: true,
      shop: result.shop,
      installUrl: result.installUrl,
      confirmUrl: result.confirmUrl,
    });
  }

  if (intent === "forget-store") {
    const domain = String(form.get("shop") ?? "").trim().toLowerCase();
    if (domain === session.shop.trim().toLowerCase()) {
      return json({
        ok: false,
        message: "Can’t disconnect the store you’re viewing from — uninstall the app there instead (clean uninstall purges everything).",
      });
    }
    // B1: scope the target INSIDE the verified fleet before any destructive
    // work. An arbitrary submitted domain can no longer initiate deletion.
    let store;
    try {
      ({ store } = await requireAuthorizedStore(request, { shop: domain }));
    } catch (err) {
      if (err instanceof Response && err.status === 404) {
        return json({ ok: false, message: "That store isn’t in your workspace." }, { status: 404 });
      }
      throw err;
    }
    await purgeStoreData({ id: store.id });
    return json({ ok: true, message: `${store.shop} disconnected and its metric data deleted.` });
  }

  return json({ ok: false, message: "Unknown action." });
};

interface Result {
  ok: boolean;
  message?: string;
  installUrl?: string;
  confirmUrl?: string;
  shop?: string;
}

export default function Stores() {
  const { currentShop, stores } = useLoaderData<typeof loader>();
  const connectFetcher = useFetcher<Result>();
  const forgetFetcher = useFetcher<Result>();
  const [connectShop, setConnectShop] = useState("");
  const connecting = connectFetcher.state !== "idle";

  return (
    <Page>
      <TitleBar title="Connected stores" />
      <Layout>
        <Layout.Section>
          <Card>
            <Text as="h2" variant="headingMd">
              Connected stores
            </Text>
            {stores.length === 0 ? (
              <Text as="p" variant="bodyMd" tone="subdued">
                None yet — add your first store below. Totals begin accruing from the last 60 days.
              </Text>
            ) : (
              <List>
                {stores.map((s) => (
                  <List.Item key={s.id}>
                    <InlineStack gap="300" align="start" blockAlign="center" wrap>
                      <Text as="span" variant="bodyMd">
                        {s.displayName && s.displayName.startsWith("(pending") ? (
                          <>{s.shop} <Badge tone="attention">(pending install)</Badge></>
                        ) : (
                          <>
                            {s.shop}
                            {s.shop === currentShop ? (
                              <Badge tone="success">{"you're here"}</Badge>
                            ) : null}
                          </>
                        )}
                      </Text>
                      <Badge>{`Last synced: ${formatRelative(s.lastSyncedAt)}`}</Badge>
                      {s.driftFlag ? <Badge tone="warning">drift repaired</Badge> : null}
                      {s.shop !== currentShop ? (
                        <forgetFetcher.Form method="post" style={{ display: "inline" }}>
                          <input type="hidden" name="intent" value="forget-store" />
                          <input type="hidden" name="shop" value={s.shop} />
                          <Button size="micro" variant="plain" submit>
                            Disconnect
                          </Button>
                        </forgetFetcher.Form>
                      ) : null}
                    </InlineStack>
                  </List.Item>
                ))}
              </List>
            )}
            {forgetFetcher.data && !forgetFetcher.data.ok && forgetFetcher.data.message ? (
              <div style={{ marginTop: 8 }}>
                <Banner tone="warning" title={forgetFetcher.data.message} />
              </div>
            ) : null}
            {forgetFetcher.data?.ok && forgetFetcher.data.message ? (
              <div style={{ marginTop: 8 }}>
                <Banner tone="success" title={forgetFetcher.data.message} />
              </div>
            ) : null}
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card>
            <Text as="h2" variant="headingMd">
              Connect a store
            </Text>
            <Text as="p" variant="bodySm" tone="subdued">
              Enter the myshopify address of the store to consolidate. We generate a secure
              authorization link; approving it wires the store into this dashboard instantly.
            </Text>
            <connectFetcher.Form method="post">
              <input type="hidden" name="intent" value="connect-store" />
              <div style={{ maxWidth: "420px", marginTop: "12px" }}>
                <TextField
                  label="Store address"
                  labelHidden
                  name="shop"
                  value={connectShop}
                  onChange={setConnectShop}
                  placeholder="your-second-store.myshopify.com"
                  autoComplete="off"
                  connectedRight={
                    <Button submit loading={connecting}>
                      Connect
                    </Button>
                  }
                />
              </div>
            </connectFetcher.Form>
            {connectFetcher.data && !connectFetcher.data.ok && connectFetcher.data.message ? (
              <div style={{ marginTop: 8 }}>
                <Banner tone="warning" title={connectFetcher.data.message} />
              </div>
            ) : null}
            {connectFetcher.data?.installUrl ? (
              <div style={{ marginTop: 8 }}>
                <Banner tone="success" title={`Authorize ${connectFetcher.data.shop}`}>
                  <p>
                    <a href={connectFetcher.data.installUrl} target="_blank" rel="noreferrer">
                      Install the app on {connectFetcher.data.shop} ↗
                    </a>{" "}
                    — then, signed in as that store, open its{" "}
                    <a href={connectFetcher.data.confirmUrl}>connection confirmation link</a> to
                    approve joining this dashboard. The store appears here once its admin
                    confirms.
                  </p>
                </Banner>
              </div>
            ) : null}
          </Card>
        </Layout.Section>

        <Layout.Section>
          <Card padding="300">
            <Text as="p" variant="bodySm" tone="subdued">
              Disconnection deletes this store’s local metric data only — nothing is written to the
              store. Support: “Get support” on the app listing, replies within 48 h.
            </Text>
          </Card>
        </Layout.Section>
      </Layout>
      <PageActions
        secondaryActions={[
          {
            content: "Back to dashboard",
            url: `/app?shop=${encodeURIComponent(currentShop)}&returned=1`,
          },
        ]}
      />
    </Page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
