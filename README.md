# MultiStore Metrics (dev) — Shopify embedded app

Milestone **M2** of Project WarmStart (Play 4) COMPLETE: multi-store metrics
dashboard over webhook-driven incremental aggregation with persisted per-view
filters and reconciliation that heals drift. Spec of record:
`/home/hermes/money-missions/warmstart_mvp_spec.md` (§BUILD-B).

Built on the Shopify Remix embedded app template (Node/TypeScript, Remix,
Polaris, App Bridge; `@shopify/shopify-app-remix` session-token auth — no
legacy cookies) with Prisma/SQLite.

## What M2 delivers

1. **Multi-store connection flow** — “Add another store” on the dashboard (and
   the *Connected stores* page) validates a `*.myshopify.com` address, reserves
   the store row, and hands the owner an install-authorization link; completing
   OAuth lands the store in the fleet (afterAuth registers webhooks + backfills
   60 days of orders automatically). Aggregates are keyed per `store_id`.
2. **Consolidated dashboard with per-store drilldown** — revenue / orders /
   units cards for all stores combined, plus one collapsible section per store
   with its own cards and a UTC daily breakdown table. Currencies are shown
   natively (no FX conversion — spec non-goal v1).
3. **Custom date-range picker, persisted per view** — presets (7d/30d/today) +
   a real calendar picker for custom ranges, saved in `ViewSetting`
   (one row per `(shop, view)`) and restored on return.
4. **Tag include/exclude filters, persisted per view** — same storage; resolved
   at READ time against per-order tags (`include` = at least one included tag,
   `exclude` = any excluded tag drops the order).
5. **Webhook ingestion + reconciliation** —
   `orders/create`, `orders/update`, `refunds/create` are HMAC-verified
   (via `authenticate.webhook`) and deduped on `X-Shopify-Webhook-Id`
   (`WebhookReceipt`). Facts are UPSERTed; refund attribution is a per-refund-id
   ledger (`RefundFact`), so retries/replays are idempotent by construction.
   A **nightly reconciliation** (lazy-triggered when a store goes >24 h without
   one) refetches orders from the REST Orders API, heals facts + aggregates,
   and flags surfacing drift; **every card** carries a manual *Recalculate*
   button (full 60-day refresh + honest drift report).
   A **“last synced” badge** and *reconciled* badge sit on each store card.
6. **NO display-counter reset behavior, ever** — counters derive exclusively
   from persisted fact rows; edits/refunds revise rows in place; deletion is
   not part of any data flow (disconnect/purge is explicit and separate).
7. **Aggregates persisted via Prisma** — `AggregateHour` rows keyed exactly
   `(store_id, hour_bucket, metric)` for
   `orders | units | gross_revenue | net_revenue`; tag-filtered views resolve
   from `OrderFact`/`RefundFact` at read time; reconciliation uses the same
   rollup math (proven equal by test parity).
8. **Designed states everywhere** — empty-state with custom illustration for
   zero stores / zero data in range, loading spinners per interaction, and
   explicit banners for token-expired / API-denied / compute errors. Plain-language copy, support-contact on every screen.

Extra (spec quality gates): GDPR mandatory webhooks wired
(`customers/data_request`, `customers/redact`, `shop/redact` →
`/webhooks/gdpr/*`), and app/uninstalled now purges ALL metric data +
per-view settings (clean-uninstall gate).

## Data model (added in `prisma/schema.prisma`, migration `*_m2_metrics_tables`)

| Table | Purpose |
|---|---|
| `Store` | connected shop registry; `lastSyncedAt`, `lastReconciledAt`, drift flags |
| `OrderFact` | one row per order (UPSERT revisions): gross, units, currency, tags JSON, cancelled, refunded total |
| `RefundFact` | refund ledger keyed `(store_id, refund_id)` — idempotent under replays |
| `AggregateHour` | persisted rollup `(store_id, hour_bucket, metric)` |
| `ViewSetting` | per-(shop, view) JSON: date range + tag include/exclude |
| `WebhookReceipt` | webhook-id dedupe ledger |

## Configuration

Secrets are env-only, never hardcoded or committed (copy `.env.example` →
`.env`; canonical values live in the operator's `~/.hermes/.env`):

| Variable | Value / purpose |
|---|---|
| `SHOPIFY_MM_CLIENT_ID` | Partner app client ID: `f16765ee100f95f1995e1bf16949923b` |
| `SHOPIFY_MM_SECRET` | Partner app client secret (**never commit**) |
| `SHOPIFY_MM_DEV_STORE` | `research-engine.myshopify.com` |
| `SHOPIFY_APP_URL` | public HTTPS app URL (tunnel) — set BOTH `shopify.app.toml` and dashboard to match |
| `PORT` | `6833` (**must be exported in the shell** — remix-serve reads it before dotenv) |
| `SCOPES` | `read_orders,read_products` (must match the Partner app) |

## Run

```bash
npm install
npm run setup             # prisma generate + migrate deploy -> prisma/dev.sqlite
npm run build
PORT=6833 npm run start:local   # boots on 6833 without Shopify CLI login
```

Behind the cloudflared quick tunnel: never restart the `cloudflared` process
(any restart mints a new URL and forces reinstall). To ship new code, rebuild
and restart ONLY the node server:

```bash
pkill -f 'remix-serve ./build/server'    # by pattern; the tunnel process is untouched
PORT=6833 npm run start:local &
```

## Verification

```bash
npm run typecheck         # tsc (add: "typecheck": "tsc")
npm run test              # vitest — 30 tests over the aggregation math:
                          #   refund subtraction (embedded + ledger + clamp-at-zero)
                          #   tag include/exclude composition
                          #   window/bucket/daily math, persisted↔derived parity
                          #   drift detection incl. missed-webhook + refund-drift heal
```

End-to-end webhook simulation (HMAC-signed, exercises create/update/refund/
replay/bad-HMAC against the LIVE tunnel):

```bash
python3 scripts/simulate_webhooks.py       # reads repo .env + /tmp/mm_tunnel_host
```

Observed on the last build: all handlers 200, bad HMAC 401, order edited
(units 3→2), partial refunds applied (`25 + 10 → refunded 35 → net 115`),
double-send produced ZERO duplicate rows.

## Known limitations / next milestones

- **Billing tiers, merchant-group partitioning** land in M3 (fleet is
  single-tenant dev for now).
- Offline access tokens expire (24 h under `expiringOfflineAccessTokens`);
  a stale token degrades to a designed banner (“reopen from that store’s
  admin”) rather than wrong numbers.
- Orders REST access requires merchant approval of `read_orders` — if the
  first dashboard load shows an approval error, confirm the scope on the
  Partner dashboard and reinstall once (re-consent), then counters backfill.

## Roadmap

M1 scaffold+OAuth ✅ → **M2 dashboard/filters/webhooks/agg ✅ (this)** →
M3 billing plans + store tiers → M4 reconciliation hardening + widget + listing.

---

🥚 For whoever's reading this at 2am wondering if the thing they're building
matters: it does. Built over long nights by a guy who runs a restaurant,
writes software, and answers his own phone. Ship it.
