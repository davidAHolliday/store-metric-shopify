import type { LoaderFunctionArgs } from "@remix-run/node";
import { useLoaderData } from "@remix-run/react";
import {
  Page,
  Layout,
  Text,
  Card,
  BlockStack,
  InlineStack,
  Badge,
} from "@shopify/polaris";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticate, apiVersion, DEV_STORE } from "../shopify.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticate.admin(request);
  return { shop: session.shop, apiVersion, devStore: DEV_STORE };
};

/**
 * M1 placeholder home — proves embedded OAuth/session-token boot.
 * Dashboard features (multi-store cards, date ranges, tag filters) land in M2.
 */
export default function Index() {
  const { shop, apiVersion, devStore } = useLoaderData<typeof loader>();
  return (
    <Page>
      <TitleBar title="MultiStore Metrics" />
      <Layout>
        <Layout.Section>
          <Card>
            <BlockStack gap="400">
              <InlineStack gap="300" align="start">
                <Badge tone="success">M1 scaffold OK</Badge>
                <Badge tone="info">OAuth session-token flow</Badge>
              </InlineStack>
              <Text as="h2" variant="headingMd">
                Connected store authenticated
              </Text>
              <Text as="p" variant="bodyMd">
                Embedded authentication is wired (App Bridge session tokens, no
                legacy cookies). Dashboard (consolidated revenue, custom date
                ranges, tag filters) arrives in milestone M2.
              </Text>
            </BlockStack>
          </Card>
        </Layout.Section>
        <Layout.Section variant="oneThird">
          <Card>
            <BlockStack gap="200">
              <Text as="h2" variant="headingMd">
                Config
              </Text>
              <Text as="p" variant="bodyMd">
                Shop: {shop}
                <br />
                Dev store: {devStore}
                <br />
                API version: {apiVersion}
                <br />
                Scopes: read_orders, read_products
              </Text>
            </BlockStack>
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}
