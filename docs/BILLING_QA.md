# M3 Billing QA Walkthrough (Rob)

**Scope:** Free / Pro $9.99 (14-day trial) / Scale $19.99, plan gating, upgrade–
downgrade–cancel flows, webhook-synced plan state, jubilee-trap uninstall guard,
merchant partitioning, CSV export.

**Server:** :6833, `MM_EMBEDDED=0`, tunnel `https://diamond-centuries-joel-singh.trycloudflare.com` (cloudflared pid 181663). Health: `python3 scripts/health2.py`.

---

## 0. ONE-TIME PREREQUISITE (blocks live Billing-API calls)

Shopify rejected `appSubscriptionCreate` with *"Apps without a public distribution
cannot use the Billing API"* — the Partner app's distribution isn't switched to
a public distribution yet.

**Rob, in the Partner dashboard:** Apps → MultiStore Metrics (dev) →
**Distribution** → choose **AppStore / Public distribution** (leave unpublished;
unpublished+public ⇒ charges are automatically TEST charges, nothing bills).

After that, every flow below is fully clickable and `$0`.

## 1. Click-path: buy Pro with the 14-day trial

1. Open the app (admin → Apps → MultiStore Metrics (dev)) — or standalone
   `https://…trycloudflare.com/app?shop=research-engine.myshopify.com`.
2. Dashboard shows the plan strip top-left: `Free plan · 1/1 connected stores`
   with links **See Pro features** / **Plan & billing**.
3. Click **Plan & billing** → `/app/billing`:
   - Header card: **Current plan: Free**, TEST-mode note, status badge.
   - Three plan cards. Click **Upgrade to Pro…**.
4. **Confirmation modal (in-app, step 1 of 2)** — lists price "$9.99 per month,
   first 14 days free", features, and says the next step is Shopify's approval
   page. Click **Continue to approval page**.
5. Shopify-hosted **approval page (step 2 of 2)** — TEST charge, click approve.
6. Redirect back to `/app/billing?returned=1` → green banner *"Billing synced
   with Shopify — your current plan is Pro."*
7. Back on the dashboard: tag-filter fields are live again, **Download orders
   CSV** buttons appear, the plan strip reads `Pro plan · 1/3 connected stores`.

Verify in DB if you like: `SELECT plan,status,trialEndsAt FROM Subscription;`
→ `PRO | TRIAL | <install+14d>`. The webhook (`app/subscriptions/update`)
maintains this row; the billing page additionally self-heals from
`currentAppInstallation` on every load.

## 2. Click-path: cancel (fair-grace)

1. `/app/billing` → **Cancel subscription…** (red button, bottom card).
2. Confirmation modal spells out: data kept, access until end of paid period,
   no fee. Confirm.
3. Banner confirms with the exact date: *"you keep full access until YYYY-MM-DD…"*.
   Status badge: `Cancelled — grace until period end`. Dashboard keeps working
   at Pro features until then; after the date the app is back on Free — stores
   and history stay readable (Free caps apply: 1 store readable, 30-day window,
   an honest banner explains what's hidden and why). **Nothing is ever deleted
   by a downgrade** — only uninstall purges.

## 3. Click-path: upgrade/downgrade between paid tiers

Same flow as §1 with **Upgrade to Scale** / **Switch down to Pro** buttons.
While a checkout is `PENDING`, the current plan keeps governing the app
(the merchant is never locked out mid-change); the webhook finalizes state.

## 4. Plan gates to spot-check

| Attempt | Expected |
|---|---|
| Free plan → connect 2nd store (Dashboard or Connected stores) | Rejected with reason + upgrade pointer; nothing created |
| Free plan → dashboard | Tag filters hidden w/ "paused, not deleted" notice; 30-day history note if range is wider |
| Free plan → CSV buttons | "Compare plans" upsell instead; direct URL `/app/export/orders` redirects to `/app/billing?upsell=csv` (no 403, no blank) |
| Pro → 4th store | Blocked politely (cap 3); Scale → 11th blocked |

## 5. Headless/API-level verification (no browser)

```bash
python3 scripts/m3_verify_headless.py            # billing lifecycle + webhook sync + idempotency
python3 scripts/m3_verify_partition_csv.py       # partition isolation + CSV gate (seeds sim data, purges after)
python3 scripts/m3_verify_uninstall_reinstall.py # jubilee trap on the LIVE server (session auto-restored)
```

Latest results (2026-12-12): headless — all PASS except the two remote
`appSubscriptionCreate`/`Cancel` legs marked **BLOCKED** pending §0 (simulated
approval webhooks prove everything downstream); partition/CSV — 13/13 PASS;
uninstall/reinstall — 10/10 PASS.

## 6. Unit/CI gates

`tsc` clean · `npm run build` ok · `vitest` **81/81** (billing state
transitions incl. cancel-grace/trial/refund-window, partition isolation,
jubilee purge cascade, CSV RFC-4180 + formula-injection shape, M3.2 hosted
plan-picker link-out contract).

## 6b. M3.2 — billing model shift: Shopify App Pricing (hosted plan picker)

The app is now enrolled in **Shopify App Pricing** (previously "Managed
Pricing"): plans (Pro $9.99 w/14-day trial, Scale $19.99) are configured in
the Partner Dashboard and **Shopify hosts the "Select a plan" page inside the
admin**. Verified live (Rob approved a Scale upgrade on that page). Under this
model the Billing API is unavailable — `appSubscriptionCreate` (and
`appSubscriptionCancel`) are rejected with *"Cannot use Billing API when on
Shopify App Pricing"* — so:

- **All plan CTAs on `/app/billing` are link-outs** to the documented hosted
  plan-selection page:
  `https://admin.shopify.com/store/:store_handle/charges/:app_handle/pricing_plans`
  (`:app_handle` = `multistore-metrics-dev` from `shopify.app.toml`; helper
  `hostedPlanPickerUrl()` in `app/lib/billing.ts`).
- **Upgrade / downgrade** = pick the plan there. **Cancel** = select the Free
  plan there (Shopify schedules the cancellation for the end of the paid
  period — same fair-grace outcome as before; `SUBSCRIPTION_CANCELLATION_
  SCHEDULED` event). No refund-dark-pattern flows; data preservation wording
  kept in-app.
- **Kept unchanged and verified working:** app/subscriptions/update webhook →
  Subscription mirror reduction, gating via `effectivePlan()`, and the
  self-healing re-sync on every billing-page load (it absorbs the redirect
  back from the hosted page).
- Legacy Billing-API code (`requestPlanChange`/`cancelActiveSubscription`)
  remains in `billing.server.ts` as a documented fallback only; a route-level
  test pins that `/app/billing` performs **no** Billing API mutation.
- `scripts/m3_verify_headless.py` updated: an App Pricing rejection counts as
  the expected model (previously a "blocked" prerequisite).

## 7. Notes / deviations

- **Billing webhook topic provisioning:** `app/subscriptions/update` is NOT
  creatable via the REST webhooks API (422 invalid topic — same class as the
  GDPR topics, M2.6b). It is declared in `shopify.app.toml` (provisioned by
  `shopify app deploy`) and plan state additionally self-heals via
  `syncSubscriptionFromShopify()` on every `/app/billing` load and in
  `afterAuth`, so gating is correct even before the TOML subscription
  delivers. The route `webhooks.app.subscriptions.update.tsx` consumes the
  deliveries (verified HMAC-signed, idempotent).
- **Demo dataset:** the M3 jubilee-trap uninstall test legitimately wiped all
  metric rows (that is its job); `scripts/seed_demo_dataset.py` re-seeded
  ~60 orders/60 days via the signed-webhook path and the dashboard view was
  widened to 30 days (`scripts/set_view_30d.py`). Owner sees ~26 orders /
  ~$21K consolidated in the Free 30-day window.
- **Token identity:** the dev offline session carries `userId = NULL` (minted
  via the login-form path), so partition ids resolve to the `shop:<domain>`
  anchor. When a merchant re-authenticates through the embedded/OAuth flow,
  ids become `uid:<userId>` — both namespaces are merchant-unique; the
  migration backfill picks whichever is available (precedence documented in
  `app/lib/billing.ts`).
- **Widget whitelabel + email digest** ship as Scale capability flags in M3;
  the widget/digest implementations themselves are M4 scope per spec.
- Test charges are stamped explicitly (`MM_BILLING_TEST!=0` default) ON TOP of
  the unpublished-app automatic test mode; flip `MM_BILLING_TEST=0` on the
  production listing.
- Cancellation uses `prorate:false` + period-end grace (fairness gate); change
  refunds happen inside Shopify's own flows.


## §7 — Partner API auth lessons (2026-12-12, M3.11)
- Endpoint: https://partners.shopify.com/{PARTNER_ID}/api/{VERSION}/graphql.json
  (PARTNER_ID ≠ org id: it's the partners.shopify.com URL number. Rob's = 5239054; 239568922 is the dev-dashboard org id.)
- Auth header: X-Shopify-Access-Token with a token from a **Partner API client**
  (Organization settings → Users → Security → Partner API clients). Needs
  "Manage apps" permission for activeSubscription queries.
- The "App CLI automation token" (atkn_...) from dev-dashboard Settings is a
  DIFFERENT credential — CLI-only, returns 401 'Invalid access token' on the
  Partner GraphQL endpoint.
- Requirements for activeSubscription(): public app (App Pricing) + partner
  client with Manage apps. Dev-store test-mode subscriptions appear too.
- Shop identification: Partner API wants shop GID (resolve via Admin API
  `{ shop { id } }`) or query app.subscribers by connection + filter domain.


## §8 — Community-reported App Pricing parity bugs (context for §7, 2026-12-12)
Shopify staff have repeatedly directed developers toward the Partner API for
subscription truth under App Pricing; related forum threads:
- Bug: Shopify App Pricing (Nov–Dec, 39912) — Admin shows selected plan while
  Partner API disagrees; staff claimed fix Dec 9, retest unconfirmed.
- Managed-pricing webhook timing (Oct, 38716) — Admin shows paid time after
  reinstall while Admin API activeSubscriptions is empty; staff point to
  Partner API activeSubscription (deferred downgrades show current paid plan +
  pendingUpdate).
- Migration tooling thread (Sept, 38114) — webhook/Admin API still work per one
  dev; staff recommend moving subscription checks to the Partner API.
Conclusion adopted in code (M3.11/M3.10): Admin-API mirror + webhooks remain as
FAST PATHS; Partner API activeSubscription(appId, shopId) is the ORACLE.
Identified follow-ups (M4): (1) resolve shop GID via Admin `{shop{id}}` and use
activeSubscription(appId, shopId) — stricter than subscribers-connection scan;
(2) reconcile on app OPEN (not just approval return) so a merchant closing the
tab before redirect still converges; (3) render pendingUpdate as the upcoming
plan while retaining current access until effective.

## §9 — Token rotation doctrine (DEFINITIVE, observed 2026-12-12)
expiringOfflineAccessTokens: every store's offline token expires ~1h after the
LAST app-open FROM THAT STORE'S ADMIN. Consequences:
- Visited store: token auto-refreshed on each open; reconcile works.
- Unattended store: token expires; webhooks CONTINUE flowing (no token needed)
  so live data stays current; history RECONCILE (backfill/rewrite) pauses until
  someone opens the app from that store's admin once (mints fresh token).
- The banner system (M3.15) reflects this: fresh-receipt => INFO tone,
  no-receipt => WARNING tone.
DO NOT promise silent cross-store token refresh — it contradicts Shopify's
security model. Product answer = the Reconnect CTA (M4 backlog).
