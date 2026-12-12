/**
 * Shared shell + classes for the public legal pages (/privacy, /terms).
 * Keeps both pages visually consistent (Polaris-loaded by the route, plus a
 * small inline <style> for prose typography) and gives them a common header
 * with a link back to the app.
 */
import type { ReactNode } from "react";
import { Link } from "@remix-run/react";
import { AppProvider as PolarisAppProvider, InlineStack, Text } from "@shopify/polaris";

export const LEGAL_LAST_UPDATED = "December 12, 2026";
export const SUPPORT_EMAIL = "dochollidaymedia@gmail.com";

const STYLE = `
.mm-legal-body { max-width: 720px; font-size: 14px; line-height: 1.6; }
.mm-legal-body h2 { margin: 20px 0 6px; font-size: 16px; }
.mm-legal-body ul { padding-left: 20px; margin: 6px 0; }
.mm-legal-body li { margin-bottom: 4px; }
.mm-legal-body a { color: #2e74e9; }
.mm-legal-nav { padding: 12px 20px; border-bottom: 1px solid #e3e3e3; background: #fff; }
`;

export function LegalShell({
  active,
  children,
}: {
  active: "privacy" | "terms";
  children: ReactNode;
}) {
  return (
    // Polaris context so public legal pages can use Polaris components server-side
    // (the admin-only AppProvider in routes/app.tsx never mounts on public paths).
    <PolarisAppProvider i18n={[{ Polaris: { Common: { undo: "Undo" } } }]}>
      <style>{STYLE}</style>
      <nav className="mm-legal-nav">
        <InlineStack align="space-between" blockAlign="center">
          <InlineStack gap="400">
            <Link to="/" prefetch="none" data-active="brand">
              <Text as="span" variant="headingSm" fontWeight="bold">
                MultiStore Metrics
              </Text>
            </Link>
            <Link
              to="/privacy"
              style={{
                color: active === "privacy" ? "#0b3fa0" : "#2e74e9",
                fontWeight: active === "privacy" ? 700 : 400,
              }}
            >
              Privacy
            </Link>
            <Link
              to="/terms"
              style={{
                color: active === "terms" ? "#0b3fa0" : "#2e74e9",
                fontWeight: active === "terms" ? 700 : 400,
              }}
            >
              Terms
            </Link>
          </InlineStack>
          <Text as="span" variant="bodySm" tone="subdued">
            Questions:{" "}
            <a href={`mailto:${SUPPORT_EMAIL}`} style={{ color: "#2e74e9" }}>
              {SUPPORT_EMAIL}
            </a>
          </Text>
        </InlineStack>
      </nav>
      {children}
    </PolarisAppProvider>
  );
}
