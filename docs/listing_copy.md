# Listing copy — paste-ready (App Store submission draft)

## App introduction (≤100 chars)
"Connect all your Shopify stores and see consolidated sales, orders and refunds in one live dashboard."
(count: 100 incl. spaces — trim trailing period if the field hard-caps at 100)

ALT shorter: "See every store's sales in one live dashboard. Accurate, refund-aware, never resets."

## App details (≤500)
"MultiStore Metrics gives merchants running several Shopify stores one accurate view of their business. Orders, revenue and refunds sync automatically from every connected store into a single dashboard, with custom date ranges and order-tag filters so the numbers match how you actually run your business — wholesale, samples and test orders can be excluded in one click.

Counts never reset and every card shows its last-sync time, so you always know the data is current. Upgrade plans add more stores, tag filters, CSV exports and higher store limits. Built for owners who reconciled numbers between store admins once too often."

## Features (≤80 chars each)
1. "Consolidated dashboard: revenue, orders and refunds across every store you run"
2. "Custom date ranges and order-tag filters — totals recalculated from full history"
3. "Automatic refund tracking keeps net revenue accurate without spreadsheets"
4. "Sync-health badges and one-click recalculation so you can trust every number"
5. "CSV export of orders and aggregates for accounting or BI tools (Pro)"

## Demo store URL
(leave for now — optional; point to research-engine dev store later if policy permits)

## Integrations (≤30, no 'Shopify')
"Cloudflare; Google Sheets (via CSV)"

## Support
- Preferred support channel: **Email**
- Support email: dochollidaymedia@gmail.com
- Portal URL: (optional — skip)
- Phone: (optional — skip; never hurts: 956-926-9082)

## Resources
- Privacy policy URL: `https://metrics.southsidebigburrito.com/privacy` (LIVE since M4.2 — page served by the app)
- Terms of service URL: `https://metrics.southsidebigburrito.com/terms` (LIVE)
- FAQ / Changelog / Tutorial / Docs: leave optional blank for now
- App icon: `assets/listing-final/app-icon-1200.png` (paw-trend logo)
- Screenshots (upload order): `assets/listing-final/s1-consolidated.png` (hero w/ chart), `s2-drilldown.png`, `s3-stores.png`, `s4-billing.png`, `s5-widget.png`
- Alternates: `s6-widget-themed.png` (white-label proof), `s7-drilldown-detail.png`
- All real product captures, 1600px+ (M4.17)

## Pricing details
- Public plan 1: **Free** — "1 store, 30-day history, standard dashboard"
- Public plan 2: **Pro** — "$9.99/mo, 14-day free trial — Up to 3 stores, unlimited history, tag filters, CSV export"
- Public plan 3: **Scale** — "$19.99/mo — Up to 10 stores, branded widget, email digest"
(pulls from billing config automatically if the field offers sync)

## App card subtitle (≤62)
"One dashboard for every store: live sales, refunds and sync-health"
(count: 65 — trim to: "One dashboard for every store: live sales and refunds")
ALT: "All your stores' sales in one accurate, always-current dashboard"

## Search terms (≤5, each ≤20, no 'Shopify')
1. multi store dashboard
2. consolidated sales
3. store analytics
4. sales counter
5. multi store reports

## Web search content
- Title tag (≤60): "MultiStore Metrics — Consolidated Shopify Store Analytics"
- Meta description (≤160): "Run several Shopify stores? See consolidated revenue, orders and refunds in one live dashboard. Tag filters, custom ranges, refund-aware net revenue."

## Install requirements
- Select: **My app doesn't require the Shopify Online Store or Shopify POS**
- Geographic requirements: leave all three unchecked (USD/EUR/GBP display is universal)

## Tracking (all optional — skip for now)

## Contact information
- Merchant review email: dochollidaymedia@gmail.com
- App submission email: dochollidaymedia@gmail.com

## App testing information
- Test account: **"My app doesn't require an account to use it"** (installs via Shopify OAuth; no separate login) — but the *instruction notes* field is still required, so use:

Testing instructions (≤2800):
"PASTE BETWEEN THESE LINES
1. Install the app from this listing onto your development store. The app is currently distributed for development/testing.
2. Open the app from the store admin. On first load it completes OAuth automatically and registers order/refund webhooks, then backfills up to 60 days of order history.
3. The Dashboard shows consolidated net revenue, gross sales, orders and units for every connected store, with a per-store drilldown and UTC daily breakdown table.
4. Use the 'Date range' selector (Today/7d/30d/custom) and 'Apply' to change the window; use the 'Include/Exclude orders with tag' fields to filter (type a tag, press Enter, a chip appears; changes auto-apply).
5. Press 'Recalculate' on a store card to force a full re-fetch from the Orders API; the 'Reconciled' badge updates and any drift is healed.
6. Visit the 'Connected stores' page to link an additional store (enter its myshopify domain, complete OAuth for that store).
7. Visit the 'Billing' page to compare plans; upgrading to Pro raises store limits and unlocks tag filters and CSV export (test mode charges $0 on dev stores).
8. Data: app reads orders via webhooks (orders/create, orders/updated, refunds/create) plus reconciliation pulls; deletes everything on uninstall (GDPR redact webhooks are provisioned automatically).
NOTE for testers: if the dashboard shows 'No orders in this view', the connected store has no orders in the chosen window — create a draft order marked as paid in the store admin to see live ingestion, or use a store with existing order history.
PASTE BETWEEN THESE LINES"

## Screencast URL
(required at submission; M4 records a 3-min Loom demonstrating steps 3–7. For draft save, placeholder wording is fine in instructions but URL field itself will need the real thing before SUBMIT — noted as M4 backlog.)

---
### Fields to leave EMPTY (optional) — skipped intentionally
Demo URL, Video + thumbnail, mobile/POS screenshots, Analytics/Pixel IDs, FAQ/Changelog/Tutorial/Docs links, Support portal, Developer website, pricing-info URL.

### Reminder screenshots (needs 3 desktop, 1600×900)
Shoot from the populated dashboard (the seeded $46K dataset): (1) consolidated cards, (2) store drilldown + daily table, (3) tag filter in action. Crop browser chrome. I can compose these PNGs from our HTML on the VM in 2 minutes when you reach that field — say the word.
