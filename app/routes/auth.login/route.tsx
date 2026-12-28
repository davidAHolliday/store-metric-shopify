import { useState } from "react";
import type { ActionFunctionArgs, LoaderFunctionArgs } from "@remix-run/node";
import { Form, useActionData, useLoaderData } from "@remix-run/react";
import {
  AppProvider as PolarisAppProvider,
  Button,
  Card,
  FormLayout,
  Page,
  Text,
  TextField,
} from "@shopify/polaris";
import polarisTranslations from "@shopify/polaris/locales/en.json";
import polarisStyles from "@shopify/polaris/build/esm/styles.css?url";

import { login } from "../../shopify.server";

import { loginErrorMessage } from "./error.server";

export const links = () => [{ rel: "stylesheet", href: polarisStyles }];

export const loader = async ({ request }: LoaderFunctionArgs) => {
  console.log(`[login-hop] GET ${new URL(request.url).search || "(no params)"} | cookie: ${(request.headers.get("cookie")||"none").slice(0,80)}`);
  const errors = loginErrorMessage(await login(request));
  console.log("[login-hop] login() returned form (no redirect)");

  return { errors, polarisTranslations };
};

export const action = async ({ request }: ActionFunctionArgs) => {
  console.log(`[login-hop] POST shop=${(await request.clone().formData()).get("shop")}`);
  const errors = loginErrorMessage(await login(request));
  console.log("[login-hop] login() done after POST");

  return {
    errors,
  };
};

export default function Auth() {
  const loaderData = useLoaderData<typeof loader>();
  const actionData = useActionData<typeof action>();
  const [shop, setShop] = useState("");
  const { errors } = actionData || loaderData;

  return (
    <PolarisAppProvider i18n={loaderData.polarisTranslations}>
      <Page>
        <Card>
          <form method="post" action="/auth/login" target="_top">
            <FormLayout>
              <Text variant="headingMd" as="h2">
                Log in
              </Text>
              <TextField
                type="text"
                name="shop"
                label="Shop domain"
                helpText="example.myshopify.com"
                value={shop}
                onChange={setShop}
                autoComplete="on"
                error={errors.shop}
              />
              <Button submit>Log in</Button>
            </FormLayout>
          </form>
        </Card>
      </Page>
    </PolarisAppProvider>
  );
}
