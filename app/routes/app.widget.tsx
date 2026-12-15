/**
 * /app/widget — Scale feature: whitelabel editor for the public sales ticker.
 * Per-store display name + theme color; live preview iframe; copyable embed
 * snippet. Saving requires plan caps.widgetWhitelabel (Scale) — viewing/preview
 * stays open so lower tiers can see what they'd unlock (billing untouched).
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useFetcher, useLoaderData, useNavigate, useRouteError } from "@remix-run/react";
import {
  Banner,
  Button,
  Card,
  InlineStack,
  Layout,
  Page,
  Select,
  Text,
  TextField,
} from "@shopify/polaris";
import { WidgetPreview } from "../components/dashboard-ui";
import { TitleBar } from "@shopify/app-bridge-react";
import { boundary } from "@shopify/shopify-app-remix/server";
import { useMemo, useState } from "react";
import { authenticateStandaloneAdmin } from "../shopify.server";
import prisma from "../db.server";
import { listScopedStores, effectivePlanForShop } from "../lib/billing.server";
import { PLANS } from "../lib/billing";
import { sanitizeDisplayName, sanitizeThemeColor, saveWidgetSetting } from "../lib/widget.server";

const SWATCHES = ["#2e74e9", "#0b8a5c", "#8a2be2", "#d1495b", "#e8871e", "#111827"];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const stores = await listScopedStores(session);
  const plan = await effectivePlanForShop(session.shop);
  const canEdit = PLANS[plan].caps.widgetWhitelabel;

  const url = new URL(request.url);
  const requestedId = Number(url.searchParams.get("storeId"));
  const store =
    stores.find((s) => s.id === requestedId) ?? stores[0] ?? null;

  const setting = store
    ? await prisma.widgetSetting.findUnique({ where: { storeId: store.id } })
    : null;

  return json({
    baseUrl: new URL(request.url).origin,
    currentShop: session.shop,
    planLabel: PLANS[plan].label,
    canEdit,
    stores: stores.map((s) => ({ id: s.id, shop: s.shop, displayName: s.displayName })),
    selected: store
      ? {
          id: store.id,
          shop: store.shop,
          displayName: sanitizeDisplayName(
            setting?.displayName,
            store.displayName ?? store.shop.replace(/\.myshopify\.com$/, ""),
          ),
          themeColor: sanitizeThemeColor(setting?.themeColor),
        }
      : null,
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const form = await request.formData();
  const storeId = Number(form.get("storeId"));

  // Scope check: only stores inside this merchant-org partition are editable.
  const stores = await listScopedStores(session);
  const store = stores.find((s) => s.id === storeId);
  if (!store) {
    return json({ ok: false, message: "That store is not in your workspace." }, { status: 404 });
  }

  const plan = await effectivePlanForShop(session.shop);
  if (!PLANS[plan].caps.widgetWhitelabel) {
    return json({
      ok: false,
      message: "Widget whitelabeling is a Scale-plan feature.",
    }, { status: 402 });
  }

  const saved = await saveWidgetSetting(
    storeId,
    {
      displayName: form.get("displayName"),
      themeColor: form.get("themeColor"),
    },
    store.displayName ?? store.shop.replace(/\.myshopify\.com$/, ""),
  );
  return json({ ok: true, message: `Widget for ${store.shop} updated.`, ...saved });
};

export default function WidgetEditor() {
  const data = useLoaderData<typeof loader>();
  const sessionShop = data.currentShop;
  const navigate = useNavigate();
  const fetcher = useFetcher<typeof action>();

  const [storeId, setStoreId] = useState(data.selected ? String(data.selected.id) : "");
  const [displayName, setDisplayName] = useState(data.selected?.displayName ?? "");
  const [themeColor, setThemeColor] = useState(data.selected?.themeColor ?? "#2e74e9");

  const widgetSrc = useMemo(() => (data.selected ? `${data.baseUrl}/widget/${data.selected.id}` : null), [data]);

  const embedSnippet = data.selected
    ? `<iframe src="${data.baseUrl}/widget/${data.selected.id}" width="460" height="300" style="border:0;border-radius:12px;overflow:hidden;" loading="lazy" title="Live sales"></iframe>`
    : null;

  const busy = fetcher.state !== "idle";
  const savedMsg = fetcher.data?.ok
    ? fetcher.data.message
    : !fetcher.data?.ok
      ? fetcher.data?.message
      : undefined;

  function onSelectStore(id: string) {
    const num = Number(id);
    if (Number.isInteger(num)) {
      navigate(`/app/widget?shop=${encodeURIComponent(data.currentShop)}&storeId=${num}`);
    }
  }

  const options = data.stores.map((s) => ({
    label: s.displayName ?? s.shop.replace(/\.myshopify\.com$/, ""),
    value: String(s.id),
  }));

  return (
    <Page title="Sales widget" fullWidth>
      <TitleBar title="Sales widget" />
      <Layout>
        {!data.canEdit && (
          <Layout.Section>
            <Banner
              tone="info"
              title={`White-labeling is a Scale-plan feature (you’re on ${data.planLabel})`}
            >
              <p>
                Your public widget is live with default styling. Upgrade to Scale to change the
                display name and colors, without branding watermarks.
              </p>
              <Button url="/app/billing" variant="secondary">Compare plans</Button>
            </Banner>
          </Layout.Section>
        )}
        {savedMsg && (
          <Layout.Section>
            <Banner
              tone={fetcher.data?.ok ? "success" : "warning"}
              title={savedMsg}
              onDismiss={undefined}
            />
          </Layout.Section>
        )}

        {data.stores.length === 0 ? (
          <Layout.Section>
            <Card>
              <Banner tone="info" title="Connect a store first">
                <p>The sales widget appears once you have at least one connected store.</p>
                <Button url="/app/stores" variant="secondary">Connected stores</Button>
              </Banner>
            </Card>
          </Layout.Section>
        ) : (
          <>
            <Layout.Section variant="oneHalf">
              <Card>
                <Text as="h2" variant="headingMd">Ticker settings</Text>
                <Select
                  label="Store"
                  options={options}
                  value={storeId}
                  onChange={onSelectStore}
                  disabled={busy}
                />
                <div style={{ marginTop: "12px" }}>
                  <TextField
                    label="Display name (shown publicly)"
                    value={displayName}
                    onChange={setDisplayName}
                    maxLength={64}
                    autoComplete="off"
                    helpText="Blank resets to the store nickname."
                  />
                </div>
                <div style={{ marginTop: "12px" }}>
                  <Text as="p" variant="bodyMd" fontWeight="semibold">Theme color</Text>
                  <InlineStack gap="200" wrap>
                    {SWATCHES.map((c) => (
                      <button
                        key={c}
                        type="button"
                        onClick={() => setThemeColor(c)}
                        aria-label={`Theme ${c}`}
                        style={{
                          width: 28, height: 28, borderRadius: 6, cursor: "pointer",
                          background: c,
                          outline: themeColor.toLowerCase() === c ? "2px solid #1f2b3f" : "none",
                          outlineOffset: 2, border: "1px solid rgba(0,0,0,.15)",
                        }}
                      />
                    ))}
                  </InlineStack>
                  <div style={{ maxWidth: 180, marginTop: "8px" }}>
                    <TextField
                      label="Custom hex"
                      value={themeColor}
                      onChange={(v) => setThemeColor(v.startsWith("#") ? v : `#${v}`)}
                      maxLength={9}
                      autoComplete="off"
                    />
                  </div>
                </div>
                <div style={{ marginTop: "16px" }}>
                  <fetcher.Form method="post">
                    <input type="hidden" name="storeId" value={storeId} />
                    <input type="hidden" name="displayName" value={displayName} />
                    <input type="hidden" name="themeColor" value={themeColor} />
                    <Button submit variant="primary" loading={busy} disabled={!data.canEdit}>
                      Save widget settings
                    </Button>
                  </fetcher.Form>
                </div>
              </Card>
            </Layout.Section>

            <Layout.Section variant="oneHalf">
              {data.selected && (
                <Card>
                  <Text as="h2" variant="headingMd">Preview (live)</Text>
                  <WidgetPreview
                    storeId={Number(storeId)}
                    displayName={displayName}
                    themeColor={themeColor}
                    shop={data.currentShop}
                  />
                  <p style={{ marginTop: "8px" }}>
                    <Text as="span" variant="bodySm" tone="subdued">
                      Live replica of the public widget — reflects saved theme and current
                      numbers; public page refreshes at most every 60&nbsp;s. Unsaved edits
                      apply on save.
                    </Text>
                  </p>
                </Card>
              )}
            </Layout.Section>

            {embedSnippet && (
              <Layout.Section>
                <Card>
                  <Text as="h2" variant="headingMd">Embed anywhere</Text>
                  <Text as="p" variant="bodySm" tone="subdued">
                    Paste into any theme section, landing page, or intranet panel.
                  </Text>
                  <pre
                    style={{
                      background: "#f4f5f7", borderRadius: 8, padding: "12px",
                      fontSize: 12, overflowX: "auto", whiteSpace: "pre-wrap",
                      userSelect: "all",
                    }}
                  >{embedSnippet}</pre>
                </Card>
              </Layout.Section>
            )}
          </>
        )}
      </Layout>
    </Page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
