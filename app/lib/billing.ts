/**
 * PURE billing + partitioning + CSV logic (M3) — mirrors ./aggregation.ts
 * philosophy: ZERO Prisma/network here, so every gate, state transition and
 * byte of exported CSV is covered by vitest.
 *
 * Spec §Tech requirements (Billing) + §Quality gates:
 *   Free  : 1 store, 30-day history, standard cards
 *   Pro   : $9.99/mo, 14-day trial — up to 3 stores, unlimited history,
 *           tag filters, CSV export
 *   Scale : $19.99/mo — 10 stores, widget whitelabel, email digest
 */

// ---------------------------------------------------------------------------
// Plans & capabilities
// ---------------------------------------------------------------------------

export const PRO_TRIAL_DAYS = 14;

export interface Capabilities {
  maxStores: number;
  /** null = unlimited history (Pro/Scale). Number = rolling window in days (Free: 30). */
  historyDays: number | null;
  tagFilters: boolean;
  csvExport: boolean;
  widgetWhitelabel: boolean;
  emailDigest: boolean;
}

export const PLANS = {
  FREE: {
    key: "FREE",
    label: "Free",
    priceMonthly: 0,
    blurb: "One store, 30-day history, standard cards.",
    trialDays: 0,
    caps: {
      maxStores: 1,
      historyDays: 30,
      tagFilters: false,
      csvExport: false,
      widgetWhitelabel: false,
      emailDigest: false,
    } as Capabilities,
  },
  PRO: {
    key: "PRO",
    label: "Pro",
    priceMonthly: 9.99,
    blurb: "Up to 3 stores, unlimited history, tag filters, CSV export. First 14 days free.",
    trialDays: PRO_TRIAL_DAYS,
    caps: {
      maxStores: 3,
      historyDays: null,
      tagFilters: true,
      csvExport: true,
      widgetWhitelabel: false,
      emailDigest: false,
    } as Capabilities,
  },
  SCALE: {
    key: "SCALE",
    label: "Scale",
    priceMonthly: 19.99,
    blurb: "Everything in Pro, up to 10 stores, white-labelled widget, email digest.",
    trialDays: 0,
    caps: {
      maxStores: 10,
      historyDays: null,
      tagFilters: true,
      csvExport: true,
      widgetWhitelabel: true,
      emailDigest: true,
    } as Capabilities,
  },
} as const;

export type PlanName = keyof typeof PLANS; // "FREE" | "PRO" | "SCALE"

export const PLAN_ORDER: PlanName[] = ["FREE", "PRO", "SCALE"];

export function isPlanName(v: unknown): v is PlanName {
  return typeof v === "string" && v.toUpperCase() in PLANS;
}

/** Defensive parse — never trust a stored/API plan string. Unknown → FREE. */
export function planOf(v: unknown): PlanName {
  const raw = String(v ?? "").toUpperCase();
  if (isPlanName(raw)) return raw as PlanName;
  // Tolerant match: hosted-picker entries can decorate the plan name
  // ("Doc Tech — SCALE monthly", "Pro (14d trial)"). First tier keyword wins,
  // longest first so SCALE beats... (no overlap, but ordered for clarity).
  for (const tier of ["SCALE", "PRO"] as PlanName[]) {
    if (raw.includes(tier)) return tier;
  }
  return "FREE";
}

export function rankPlan(p: PlanName): number {
  return PLAN_ORDER.indexOf(p);
}

export function isAtLeast(actual: PlanName, required: PlanName): boolean {
  return rankPlan(actual) >= rankPlan(required);
}

// ---------------------------------------------------------------------------
// Subscription state machine (webhook-synced)
// ---------------------------------------------------------------------------

export type SubscriptionStatus =
  | "PENDING" // hosted-payment checkout opened, not yet approved
  | "TRIAL" // Pro trial running
  | "ACTIVE" // paying
  | "CANCEL_PENDING" // merchant cancelled — fair grace until currentPeriodEnd
  | "CANCELLED" // past the grace boundary
  | "DECLINED"
  | "EXPIRED"
  | "FROZEN"; // payment hiccup — entitlement held, surfaced honestly

export interface SubscriptionSnapshot {
  plan: PlanName;
  status: SubscriptionStatus;
  appSubscriptionId: string | null;
  trialEndsAt: string | null; // ISO
  currentPeriodEnd: string | null; // ISO
}

export const EMPTY_FREE_SNAPSHOT: SubscriptionSnapshot = {
  plan: "FREE",
  status: "ACTIVE",
  appSubscriptionId: null,
  trialEndsAt: null,
  currentPeriodEnd: null,
};

/** Trial row for the Pro plan starting `nowIso`. */
export function proTrialStart(nowIso: string): SubscriptionSnapshot {
  return {
    plan: "PRO",
    status: "TRIAL",
    appSubscriptionId: null,
    trialEndsAt: new Date(new Date(nowIso).getTime() + PRO_TRIAL_DAYS * 86400_000).toISOString(),
    currentPeriodEnd: null,
  };
}

/**
 * The plan that actually GOVERNS the app right now — including the two
 * merchant-fairness rules the spec's quality gate demands:
 *  - trial running  → paid-tier entitlement (Pro)
 *  - cancelled before period end → entitlement held until currentPeriodEnd
 *    (the "refund-before-period-end" gate: access is never snatched back early)
 */
export function effectivePlan(
  snap: SubscriptionSnapshot | null,
  nowIso: string,
): PlanName {
  if (!snap) return "FREE";
  const now = new Date(nowIso).getTime();
  switch (snap.status) {
    case "TRIAL":
      return snap.trialEndsAt && now < new Date(snap.trialEndsAt).getTime() ? snap.plan : "FREE";
    case "ACTIVE":
    case "PENDING": // keep serving the CURRENT plan until a change is approved
    case "FROZEN": // fair grace: frozen ≠ revoke; UI shows payment-fix notice
      return snap.plan;
    case "CANCEL_PENDING":
      return snap.currentPeriodEnd && now < new Date(snap.currentPeriodEnd).getTime()
        ? snap.plan
        : "FREE";
    case "CANCELLED":
    case "DECLINED":
    case "EXPIRED":
      return "FREE";
  }
}

export interface BillingEvent {
  type:
    | "checkout_opened" // appSubscriptionCreate succeeded → confirmationUrl issued
    | "subscription_accepted" // webhook: purchase accepted/active (starts trial when trial_end in future)
    | "subscription_declined"
    | "subscription_expired"
    | "subscription_frozen"
    | "subscription_cancelled" // merchant cancelled — fair-grace window starts
    | "unsubscribe"; // JUBILEE TRAP: uninstalled — EVERYTHING goes
  plan?: unknown; // subscription name ("Pro"/"Scale")
  appSubscriptionId?: string | null;
  trialEndsAt?: string | null;
  currentPeriodEnd?: string | null;
  confirmationUrl?: string | null; // checkout_opened only
  at: string; // ISO
}

/**
 * Reduce one billing event onto the local snapshot. Returned null means
 * "forget the subscription entirely" (uninstall = Jubilee trap — the local
 * row MUST vanish along with all metric data; the uninstall route enforces
 * the data purge, this enforces the subscription wipe).
 */
export function reduceBillingEvent(
  prev: SubscriptionSnapshot | null,
  ev: BillingEvent,
): SubscriptionSnapshot | null {
  switch (ev.type) {
    case "checkout_opened": {
      // Entitlement governance does NOT move until approval: keep the CURRENT
      // plan (FREE when no previous subscription) and only mark the checkout
      // pending. The requested plan is remembered by the confirmationUrl hop.
      const base: SubscriptionSnapshot = prev
        ? { ...prev }
        : { ...EMPTY_FREE_SNAPSHOT };
      return {
        ...base,
        status: "PENDING",
        appSubscriptionId: ev.appSubscriptionId ?? base.appSubscriptionId,
        // Previous trial/period boundaries are irrelevant to a fresh checkout.
        trialEndsAt: null,
        currentPeriodEnd: null,
      };
    }
    case "subscription_accepted": {
      const plan = planOf(ev.plan);
      const trialEnds = ev.trialEndsAt ?? null;
      const trialRunning =
        trialEnds !== null && new Date(trialEnds).getTime() > new Date(ev.at).getTime();
      return {
        plan,
        status: trialRunning ? "TRIAL" : "ACTIVE",
        appSubscriptionId: ev.appSubscriptionId ?? null,
        trialEndsAt: trialRunning ? trialEnds : null,
        currentPeriodEnd: ev.currentPeriodEnd ?? null,
      };
    }
    case "subscription_declined":
    case "subscription_expired":
      // Period-end grace was already honoured while CANCEL_PENDING; the
      // expiry event is the honest end of entitlement.
      return prev ? { ...prev, status: ev.type === "subscription_declined" ? "DECLINED" : "EXPIRED" } : null;
    case "subscription_frozen":
      return prev ? { ...prev, status: "FROZEN" } : null;
    case "subscription_cancelled": {
      // Fair grace (quality gate: refund/cancel before period end): entitlement
      // is HELD until currentPeriodEnd, which the caller normally resolved from
      // the Billing API. Unknown period end → a documented, generous 30-day
      // grace from the webhook timestamp, never an instant revocation.
      const base: SubscriptionSnapshot = prev ?? { ...EMPTY_FREE_SNAPSHOT, plan: planOf(ev.plan) };
      const periodEnd = ev.currentPeriodEnd ?? new Date(new Date(ev.at).getTime() + 30 * 86400_000).toISOString();
      return {
        ...base,
        plan: prev ? base.plan : planOf(ev.plan),
        status: "CANCEL_PENDING",
        appSubscriptionId: ev.appSubscriptionId ?? base.appSubscriptionId,
        currentPeriodEnd: periodEnd,
        trialEndsAt: base.trialEndsAt,
      };
    }
    case "unsubscribe":
      return null;
  }
}

/** Map a REST app/subscriptions/update payload onto our event vocabulary. */
export function billingEventFromWebhook(payload: Record<string, unknown>): BillingEvent | null {
  const sub = (payload.app_subscription ?? payload.appSubscription ?? null) as
    | Record<string, unknown>
    | null;
  if (!sub) return null;
  const at =
    (typeof payload.updated_at === "string" ? payload.updated_at : "") ||
    (typeof sub.updated_at === "string" ? (sub.updated_at as string) : "") ||
    new Date().toISOString();
  const status = String(sub.status ?? "").toUpperCase();
  const gid = String(sub.admin_graphql_api_id ?? sub.id ?? "") || null;
  const name = sub.name ?? sub.title;
  // Local snapshot status decides whether a CANCELLED webhook is an instant
  // downgrade or the START of a fair-grace window.
  const cancelledOn =
    typeof sub.cancelled_on === "string" ? sub.cancelled_on : null;

  switch (status) {
    case "PENDING":
    case "ACCEPTED":
      // Approval continuity: treat accepted-but-not-yet-ACTIVE as accepted.
      if (status === "PENDING" && !gid) return null;
      return {
        type: "subscription_accepted",
        plan: name,
        appSubscriptionId: gid,
        trialEndsAt: typeof sub.trial_ends_on === "string" ? sub.trial_ends_on : null,
        currentPeriodEnd: null,
        at,
      };
    case "ACTIVE":
      return {
        type: "subscription_accepted",
        plan: name,
        appSubscriptionId: gid,
        trialEndsAt: typeof sub.trial_ends_on === "string" && sub.trial_ends_on ? sub.trial_ends_on : null,
        currentPeriodEnd: null,
        at,
      };
    case "DECLINED":
      return { type: "subscription_declined", plan: name, at };
    case "EXPIRED":
      return { type: "subscription_expired", plan: name, at };
    case "FROZEN":
      return { type: "subscription_frozen", plan: name, at };
    case "CANCELLED":
      // Fair grace: mapped to subscription_cancelled — the reducer holds the
      // entitlement until currentPeriodEnd (supplied from the Billing API by
      // the caller when known, else a documented 30-day grace).
      return {
        type: "subscription_cancelled",
        plan: name,
        appSubscriptionId: gid,
        currentPeriodEnd: null, // caller enriches from the Billing API
        at,
      };
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------
// Plan gating (feature writes are gated; data is NEVER destroyed by gating)
// ---------------------------------------------------------------------------

export interface PlanGate {
  allowed: boolean;
  /** Honest, actionable reason for the merchant when not allowed. */
  reason: string | null;
}

export function gateConnectStore(currentCount: number, plan: PlanName): PlanGate {
  const max = PLANS[plan].caps.maxStores;
  if (currentCount < max) return { allowed: true, reason: null };
  const up = rankPlan(plan) < rankPlan("SCALE");
  return {
    allowed: false,
    reason:
      `The ${PLANS[plan].label} plan covers up to ${max} connected store${max === 1 ? "" : "s"}. ` +
      (up
        ? "Upgrade to add more — everything you have already connected stays untouched."
        : "Contact support if you need more than 10 stores."),
  };
}

export function gateTagFilter(plan: PlanName): PlanGate {
  if (PLANS[plan].caps.tagFilters) return { allowed: true, reason: null };
  return {
    allowed: false,
    reason: "Tag filtering is included with the Pro plan (also in Scale). Your saved chips are kept — upgrade to Pro or Scale to switch them on.",
  };
}

export function gateCsvExport(plan: PlanName): PlanGate {
  if (PLANS[plan].caps.csvExport) return { allowed: true, reason: null };
  return {
    allowed: false,
    reason: "CSV export is included with Pro. Upgrade any time — Free keeps collecting data meanwhile.",
  };
}

/**
 * Free-plan history window: clamp the view's start to the last N days.
 * Returns the (possibly moved) start plus an honest `clamped` flag so the UI
 * can say WHY older data is hidden — and that upgrading reveals it. Nothing
 * is deleted server-side ever.
 */
export function clampHistoryWindow(
  startIso: string,
  endIso: string,
  plan: PlanName,
  nowIso: string,
): { start: string; end: string; clamped: boolean } {
  const days = PLANS[plan].caps.historyDays;
  if (days === null) return { start: startIso, end: endIso, clamped: false };
  const earliest = new Date(new Date(nowIso).getTime() - days * 86400_000);
  const start = new Date(startIso);
  if (isNaN(start.getTime()) || start.getTime() >= earliest.getTime()) {
    return { start: startIso, end: endIso, clamped: false };
  }
  return { start: earliest.toISOString(), end: endIso, clamped: true };
}

// ---------------------------------------------------------------------------
// Merchant partitioning (pure half; DB scoping lives in billing.server)
// ---------------------------------------------------------------------------

export interface SessionIdentity {
  shop: string;
  /** Shopify user id of whoever authorized (BigInt serialises to string). */
  userId?: string | number | bigint | null;
}

/**
 * Pull the authorizing user's Shopify id out of a Remix/Shopify SDK session
 * WITHOUT trusting its (version-variable) typings: offline sessions sometimes
 * expose `userId`, online ones carry `onlineAccessInfo.associated_user_id`.
 * Returns null when neither exists (e.g. login-form sessions) — callers then
 * fall back to the shop-anchored partition.
 */
export function userIdFromRemixSession(
  session: unknown,
): string | null {
  const s = (session ?? {}) as {
    userId?: unknown;
    onlineAccessInfo?: { associated_user_id?: unknown } | null;
  };
  const norm = (v: unknown): string | null => {
    if (v === null || v === undefined) return null;
    const str = typeof v === "bigint" ? String(v) : String(v).trim();
    return str.length > 0 && str !== "0" ? str : null;
  };
  return norm(s.userId) ?? norm(s.onlineAccessInfo?.associated_user_id);
}

/**
 * Merchant-org partition key for a session.
 * Precedence: userId → "uid:<id>"; fallback "shop:<anchor>" (session types
 * minted by the /auth login path carry no userId). Both namespaces are
 * merchant-global, so ids never collide across merchants.
 */
export function orgIdFor(identity: SessionIdentity): string {
  const uid = identity.userId;
  const uidStr =
    uid === null || uid === undefined ? "" : String(uid).trim();
  if (uidStr.length > 0 && uidStr !== "0") return `uid:${uidStr}`;
  return `shop:${identity.shop.trim().toLowerCase()}`;
}

export interface ScopedStore {
  shop: string;
  merchantOrgId: string;
}

/**
 * Visibility rule (the cross-contamination guard):
 *   store.merchantOrgId === my org
 * OR the store IS the viewing session's own shop (an owner always sees their
 * own store regardless of which staff member authorized — same merchant by
 * definition; never another merchant's domain).
 */
export function storeVisibleTo(
  store: ScopedStore,
  identity: SessionIdentity,
): boolean {
  if (store.merchantOrgId === orgIdFor(identity)) return true;
  return store.shop.trim().toLowerCase() === identity.shop.trim().toLowerCase();
}

export function scopedStores<T extends ScopedStore>(
  stores: T[],
  identity: SessionIdentity,
): T[] {
  return stores.filter((s) => storeVisibleTo(s, identity));
}

// ---------------------------------------------------------------------------
// CSV export (RFC 4180 + spreadsheet-formula-injection guard)
// ---------------------------------------------------------------------------

export interface CsvColumn {
  key: string;
  label: string;
}

/** Escape one CSV cell; neutralise =,+,-,@-prefixed formulas in spreadsheets. */
export function csvCell(value: unknown): string {
  let s =
    value === null || value === undefined
      ? ""
      : typeof value === "number"
        ? (Number.isInteger(value) ? String(value) : value.toFixed(2))
        : String(value);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  if (/[",\n\r]/.test(s)) s = `"${s.replace(/"/g, '""')}"`;
  return s;
}

export function toCsv(columns: CsvColumn[], rows: Array<Record<string, unknown>>): string {
  const head = columns.map((c) => csvCell(c.label)).join(",");
  const body = rows.map((r) => columns.map((c) => csvCell(r[c.key])).join(","));
  return [head, ...body].join("\r\n") + "\r\n";
}

export function csvFilename(prefix: string, nowIso: string): string {
  const stamp = nowIso.slice(0, 10).replace(/-/g, "");
  return `${prefix}-${stamp}.csv`;
}

// ---------------------------------------------------------------------------
// Hosted plan-picker linkage (M3.2 — Shopify App Pricing model)
//
// The app is enrolled in Shopify App Pricing (plans configured in the Partner
// Dashboard; Shopify hosts the "Select a plan" page inside the admin). Under
// this model the Billing API mutations (appSubscriptionCreate /
// appSubscriptionCancel) are REJECTED with "Cannot use Billing API when on
// Shopify App Pricing" — so every upgrade/downgrade/cancel is a LINK OUT to
// Shopify's hosted plan selection page, where approving a plan or switching
// back to the Free plan schedules the change; the app learns the outcome via
// the app/subscriptions/update webhook + re-sync (unchanged).
//
// Documented URL pattern (shopify.dev/docs/apps/launch/billing/shopify-app-
// pricing):
//   https://admin.shopify.com/store/:store_handle/charges/:app_handle/pricing_plans
// ---------------------------------------------------------------------------

/** The `handle` from shopify.app.toml — equals the :app_handle URL segment. */
export const SHOPIFY_APP_HANDLE = "multistore-metrics-dev";

/** Deep link to Shopify's hosted plan selection page for this shop. */
export function hostedPlanPickerUrl(shop: string): string {
  const storeHandle = shop.trim().replace(/\.myshopify\.com\/?$/i, "");
  return `https://admin.shopify.com/store/${encodeURIComponent(
    storeHandle,
  )}/charges/${SHOPIFY_APP_HANDLE}/pricing_plans`;
}
