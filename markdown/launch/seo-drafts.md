# Launch Engine — MultiStore Metrics
# Draft 1 of 3: SEO article
# Target query: "how to see all Shopify stores in one dashboard" (+ variants)
# Publication: Rob's site / Hashnode / Medium cross-post

---

# How to See All Your Shopify Stores in One Dashboard (2026 Guide)

If you run more than one Shopify store, you know the ritual: open store A's
admin, note the revenue. Open store B, note it again. Open a spreadsheet,
subtract refunds, try to remember which store ran which promotion. Repeat
weekly — or worse, daily.

Shopify doesn't give you a cross-store view. Each store is a silo, and even
the admin's own analytics stop at the store boundary. Merchants running two,
three, or ten stores lose hours every month to this copy-paste reconciliation
— and the numbers still drift.

## Why Shopify stores don't "talk" to each other

Shopify's architecture treats every store as a fully independent kingdom:
separate admin, separate analytics, separate billing, separate API credentials.
That isolation is a feature for security and compliance (each store's data is
walled off), but it means multi-store owners are on their own for the
consolidation layer.

The common workarounds — and their costs:

1. **Spreadsheets + manual export.** Free, but every export is a snapshot
   that's stale the moment you download it. Refunds arrive after your export,
   and your totals quietly go wrong.
2. **Data warehouse tools** (via CSV or ETL). Powerful, but you become the
   dashboard developer. Fine for data teams; heavy for a merchant running
   product, marketing, and ops.
3. **A multi-store analytics app.** This is what apps like MultiStore Metrics
   do: connect to each store once via Shopify's official OAuth, ingest orders
   and refunds automatically, and show one consolidated view.

## What a proper consolidated dashboard should give you

Whatever tool you choose, it should pass this checklist:

- **Live ingestion, not snapshots.** Orders and refunds should arrive via
  webhooks within a minute of happening — not on tomorrow's export.
- **Refund-aware totals.** Net revenue means gross minus refunds. If the app
  shows gross and calls it a day, your numbers are wrong in the direction
  that hurts.
- **Per-currency honesty.** If one store sells in USD and another in EUR,
  "combined revenue" is meaningless unless each currency is tracked separately.
  Conversion rates change daily; your dashboard shouldn't bake in a guess.
- **Tag filtering.** Real stores mix wholesale, samples, test orders, and
  friends-and-family purchases with retail traffic. You need to include or
  exclude by tag in one click.
- **Sync transparency.** Every card should tell you when its data was last
  checked, so you can trust — or recalculate — on demand.

## The 60-second setup (MultiStore Metrics)

This is the flow in our app, and it's the standard for the category:

1. Install from the App Store on your main store.
2. OAuth completes automatically; the app registers order and refund webhooks
   and backfills your recent order history.
3. From "Connected stores," generate a secure install link for each additional
   store. Open it from that store's admin, approve, done.
4. The dashboard consolidates everything: net revenue, gross sales, orders,
   and units across every connected store, with a per-store drilldown and a
   daily breakdown table.

No CSV exports, no manual joins, no refresh ritual. The numbers are there
when you open the tab, and they're reconciled on demand.

## Multi-store reporting for agencies

If you manage client stores, the math is even better: one consolidated view
across every client store, tag filters to separate client promotions, and
CSV export for monthly reports. The per-store drilldown means you can answer
"what changed in store C this month?" without leaving the dashboard.

## Bottom line

The silo problem isn't going away — Shopify's architecture guarantees it.
The question is whether you reconcile by hand or let software do it. If
you're losing an hour a month to store-hopping, that's an hour the right
tool gives back.

---

*MultiStore Metrics is a live, refund-aware multi-store dashboard for Shopify.
Free plan for a single store; install from the [Shopify App Store](LINK).*


# DRAFT 2: SEO article
# Target: "Shopify multi store reporting" / "track sales across multiple Shopify stores"

---

# Tracking Sales Across Multiple Shopify Stores Without Losing Your Mind

Three stores. Three admins. Three analytics tabs. One spreadsheet that's
always slightly wrong.

If that's your week, here's the shorter path.

## The numbers that actually matter across stores

When you consolidate, don't just sum revenue. The cross-store metrics that
drive decisions:

- **Net revenue by store** — which store actually earns, after refunds
- **Order velocity by day** — is a store growing, plateauing, or sliding?
- **Unit economics** — orders vs. units exposes average basket size shifts
- **Tag-level truth** — exclude wholesale and samples to see real retail demand

A dashboard that only shows "total revenue across stores" hides the answer
to the only question that matters: *which store needs attention today?*

## Why refunds break naive multi-store math

A refund on store A two weeks after the sale makes store A's earlier numbers
wrong retroactively. If your spreadsheet was exported on day 12, the day-14
refund never touches it. Multiply that by three stores and a year, and your
"actual" revenue is fiction.

The fix is event-driven accounting: every refund webhook updates the original
order's net revenue. That's how MultiStore Metrics keeps totals honest — the
dashboard recomputes from the full order history, including refunds that
arrived late.

## Currency: the silent killer of combined dashboards

Store A sells in USD. Store B in EUR. "Combined revenue" requires a conversion
rate — which changes daily, and which version do you use, spot or historical?

Our approach: **never convert.** Group totals by sale currency and show the
dominant currency's ledger with the others alongside. It's honest, and it
matches how the money actually settles into your bank accounts.

## Setting it up

One install, one OAuth per store, and the dashboard does the rest. The free
tier covers a single store — enough to test the workflow — and consolidated
views unlock as you connect more.

---

*MultiStore Metrics: one dashboard for every store. Live, refund-aware,
sync-transparent.*


# DRAFT 3: Community forum answer (short-form, Shopify Community)
# Use as a reply template for multi-store questions on forums

---

Honest answer: Shopify keeps each store fully siloed, so there's no native
cross-store view — you either reconcile manually or run an app that does it.

We built MultiStore Metrics for exactly this (multi-store owners tired of the
spreadsheet ritual). How it works:

- Installs on your main store, connects additional stores via Shopify OAuth
- Orders + refunds ingest automatically via webhooks (live, not snapshots)
- One dashboard: net revenue, gross, orders, units — per store and consolidated
- Refund-aware totals, per-currency grouping (never converts silently)
- Tag filters to exclude wholesale/samples/test orders
- CSV export for your accountant

Happy to answer setup questions here. Free tier for a single store if you
want to try the workflow first.
