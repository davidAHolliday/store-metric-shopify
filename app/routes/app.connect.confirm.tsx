/**
 * /app/connect/confirm — Work package B2: authenticated post-install
 * confirmation step for a store-connection invite.
 *
 * The TARGET store's admin opens this link INSIDE the embedded app (so the
 * session's shop is verified by authenticate.admin, never a query parameter).
 * The route verifies the invite token hash, the authenticated target domain,
 * the expiry and the unused state server-side, consumes the invite exactly
 * once, and only then creates the verified workspace membership. The plain
 * query parameter alone grants nothing.
 */
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { json } from "@remix-run/node";
import { useActionData, useLoaderData, useRouteError } from "@remix-run/react";
import { Banner, Button, Card, Layout, Page, Text } from "@shopify/polaris";
import { boundary } from "@shopify/shopify-app-remix/server";
import { TitleBar } from "@shopify/app-bridge-react";
import { authenticateStandaloneAdmin } from "../shopify.server";
import {
  confirmConnectionInvite,
  hashInviteToken,
  INVITE_TTL_MS,
  normalizeShopDomain,
} from "../lib/connect.server";
import prisma from "../db.server";

export const loader = async ({ request }: LoaderFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const url = new URL(request.url);
  const token = url.searchParams.get("invite") ?? "";

  // Read-only status probe for the UI: does a valid, live invite name the
  // authenticated store? No requester/workspace details are leaked.
  const invite = await prisma.storeConnectionInvite.findUnique({
    where: { inviteTokenHash: hashInviteToken(token) },
  });
  const state =
    !invite || invite.status !== "PENDING"
      ? ("invalid" as const)
      : invite.expiresAt.getTime() <= Date.now()
        ? ("expired" as const)
        : normalizeShopDomain(session.shop) === invite.targetShop.toLowerCase()
          ? ("ready" as const)
          : ("mismatch" as const);

  return json({
    state,
    targetShop: state === "ready" && invite ? invite.targetShop : null,
    token,
    ttlDays: Math.round(INVITE_TTL_MS / 86400_000),
  });
};

export const action = async ({ request }: ActionFunctionArgs) => {
  const { session } = await authenticateStandaloneAdmin(request);
  const form = await request.formData();
  const token = String(form.get("invite") ?? "");
  const result = await confirmConnectionInvite(token, session.shop);
  return json({ result });
};

interface LoaderData {
  state: "ready" | "invalid" | "expired" | "mismatch";
  targetShop: string | null;
  token: string;
  ttlDays: number;
}

type ActionData = {
  result: { ok: boolean; message?: string; shop?: string };
};

export default function ConnectConfirm() {
  const data = useLoaderData<LoaderData>();
  const actionData = useActionData<ActionData>();

  return (
    <Page>
      <TitleBar title="Confirm store connection" />
      <Layout>
        <Layout.Section>
          <Card>
            {actionData ? (
              actionData.result.ok ? (
                <Banner tone="success" title={`${actionData.result.shop} is now connected`}>
                  <p>
                    This store now shares its metrics with the requesting dashboard. Reload the
                    requesting workspace to see it listed.
                  </p>
                </Banner>
              ) : (
                <Banner tone="warning" title="Connection not completed">
                  <p>{actionData.result.message}</p>
                </Banner>
              )
            ) : data.state === "ready" ? (
              <>
                <Text as="h2" variant="headingMd">
                  Confirm connection for {data.targetShop}
                </Text>
                <Text as="p" variant="bodyMd">
                  Approving lets the requesting dashboard include this store’s sales metrics. You
                  can disconnect it at any time from either dashboard. Invites expire after{" "}
                  {data.ttlDays} days and can be used once.
                </Text>
                <form method="post" style={{ marginTop: 12 }}>
                  <input type="hidden" name="invite" value={data.token} />
                  <Button variant="primary" submit>
                    Approve connection
                  </Button>
                </form>
              </>
            ) : (
              <Banner
                tone="warning"
                title={
                  data.state === "expired"
                    ? "This invitation has expired"
                    : data.state === "mismatch"
                      ? "This invitation is for a different store"
                      : "This invitation is not valid"
                }
              >
                <p>
                  Ask the requesting dashboard to send a new invitation. Sign in to the store
                  named in the invitation before confirming.
                </p>
              </Banner>
            )}
          </Card>
        </Layout.Section>
      </Layout>
    </Page>
  );
}

export function ErrorBoundary() {
  return boundary.error(useRouteError());
}
