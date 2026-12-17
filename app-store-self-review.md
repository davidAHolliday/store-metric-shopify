# App Store AI Self-Review (code-audit) — 2026-12-17 05:09

## ⚠️ 1.1.1 session tokens — NEEDS REVIEW
Standalone OAuth app (MM_EMBEDDED=0) — cookie-based sessions by design; App Bridge React present for UI chrome. If reviewers treat as embedded, session-token auth would be required (M4.6 re-embed path).

## ✅ 1.1.2 Shopify checkout only — LIKELY PASSING
No external checkout/payment code found (grep clean).

## ✅ 1.1.3 no theme downloads — LIKELY PASSING
No Themes/Asset API calls in codebase.

## ✅ 1.1.4 factual info — LIKELY PASSING
Storefront widget pulls real OrderFact data via webhooks; no fake popups/reviews. Demo seed data lives in dev stores' Shopify admins (real).

## ✅ 1.1.6 not a marketplace — LIKELY PASSING
Single-merchant multi-store consolidation; no seller onboarding/pay-splitting.

## ✅ 1.1.7 payments gateway — LIKELY PASSING
No payment processing; read-only analytics.

## ✅ 1.1.8 POS-only rule — LIKELY PASSING
No third-party POS integration (no Square/Clover/Lightspeed references).

## ✅ 1.1.9 buyer consent for charges — LIKELY PASSING
No cart/checkout charges of any kind.

## ✅ 1.1.10 shipping default — LIKELY PASSING
No shipping logic.

## ✅ 1.1.13 product duplication — LIKELY PASSING
No product copy features.

## ✅ 1.1.14 no agency marketplace — LIKELY PASSING
Support email only.

## ✅ 1.1.15 refunds via processor — LIKELY PASSING
App only TRACKS refunds (reads refunds/create webhook); never processes them.

## ✅ 1.1.16 no lending — LIKELY PASSING
No capital features.

## ✅ 1.2.1-3 Shopify Billing — LIKELY PASSING
Shopify App Pricing (hosted picker) + appSubscriptionCreate handled via managed pricing; plan changes in-app; decline/reinstall flows QA'd (C1/C2). NOTE: App Pricing means Billing-API mutations are link-outs by design.

## ✅ 2.2.1 uses Shopify APIs — LIKELY PASSING
OAuth + Admin API (orders, webhooks, billing) — core of the app.

## ✅ 2.2.3 App Bridge latest — LIKELY PASSING
@shopify/app-bridge-react ^4.1.6; legacy @shopify/app-bridge absent.

## ❌ 2.2.4 GraphQL Admin API only — LIKELY FAILING
REST used in: app/lib/billing.server.ts (orders.json pagination for backfill, webhooks.json registration). GraphQL used for billing. REQUIREMENT: as of Apr 2025 new public apps must be GraphQL-exclusive. Migration needed before/duing review — orders GraphQL (orders query w/ cursor) + webhookSubscribe mutation.

## ✅ 2.2.6 no admin promos — LIKELY PASSING
No admin UI extensions at all.

## ✅ 2.2.7 Max modal — LIKELY PASSING
No fullscreen/ResourcePicker usage.

## ❌ 2.3.1 install from Shopify surface — LIKELY FAILING
Connect-a-store flow asks the merchant to TYPE a myshopify.com domain (app.stores.tsx MYSHOP_RE input). Requirement: install/initiate only on Shopify-owned surfaces; no manual shop-domain entry. MITIGATION: this is a fleet-add flow (post-install), not the install flow itself — but the requirement text also covers configuration. Safer: Shopify admin deep link per store or DOM-based store picker.

## ✅ 2.3.2 OAuth immediately — LIKELY PASSING
authenticate.admin on all /app routes; login path redirects to Shopify OAuth.

## ✅ 2.3.3 redirect to app UI after install — LIKELY PASSING
afterAuth → dashboard; verified in QA A1.

## ✅ 2.3.4 reinstall OAuth — LIKELY PASSING
Uninstall purge (jubilee) + fresh OAuth on reinstall; QA'd twice this week.

## ✅ 3.1.1 TLS — LIKELY PASSING
HTTPS via Cloudflare named tunnel (metrics.southsidebigburrito.com); no HTTP fallback.

## ✅ 3.2.1 read_all_orders scope — LIKELY PASSING
Not requested; app ingests via webhooks (all future orders) + 60-day REST window — no need for full history scope.

## ✅ 3.2.2-5 other special scopes — LIKELY PASSING
None requested (no payment mandate/checkout ext/pixel/chat scopes).

## ✅ 5.x category-specific — LIKELY PASSING
No shopify.extension.toml (absent) — app is admin-only analytics + standalone widget; none of the category groups apply.

