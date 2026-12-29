# Work package B — tenant authorization (implementation notes)

**Status:** Implemented on `master` (see commits below). All gates pass:
`npx tsc --noEmit` clean, `npm test` 131/131, `npm run build` OK.
**Not owner-verified:** no real multi-store browser run yet (needs two dev
stores); existing legacy data not audited.

## B1 — centralized authorization (verified)

- `app/lib/auth.server.ts`: `authorizedStoreScope` / `findAuthorizedStore` /
  `requireAuthorizedStore`. Every store-scoped mutation resolves its target
  ONLY inside the fleet of the `authenticate.admin`-verified session
  (`listScopedStores`). Out-of-scope targets are indistinguishable from
  nonexistent ones (bare 404, no owner info leaked) and no Shopify API call or
  DB mutation happens before the check.
- `app/routes/app.stores.tsx` `forget-store`: scoped by domain; deletion runs
  on the authorized row's ID (`purgeStoreData({ id })`); current-shop
  prohibition preserved.
- `app/routes/app._index.tsx` `recalc-store`: scoped by ID before any offline
  session read or `reconcileStore` call; token never appears in responses.
- Loaders/exports/widget/billing audit: `app.export.$dataset`,
  `app.widget.tsx` (loader + action), `app.widget.data.$storeId` and
  `app.billing.*` already resolve through `listScopedStores` / the verified
  session shop only; no out-of-scope paths found.
- **Mismatch fix:** `listScopedStores` now normalizes the session identity
  through `userIdFromRemixSession` before calling `storeVisibleTo`, so it can
  no longer disagree with `orgIdForSession` for online sessions
  (`onlineAccessInfo.associated_user_id`).

## B2 — verified connection membership (verified logic; owner items below)

- New Prisma model `StoreConnectionInvite` (migration
  `20261229000000_store_connection_invites`, applied new-table-only via
  `prisma migrate deploy` — no reset, no destructive ops).
- `app/lib/connect.server.ts`: one shared service. `createConnectionInvite`
  issues a one-use random token stored **only as sha256**, 7-day expiry,
  superseding prior pending invites for the same pair. `confirmConnectionInvite`
  verifies token hash + the *authenticated* target domain + expiry + unused
  state server-side, consumes the invite atomically (`updateMany PENDING→ACCEPTED`,
  `count === 1`), refuses stores already owned by an unrelated workspace, and
  only then sets `Store.merchantOrgId`.
- `app/routes/app.connect.confirm.tsx`: authenticated post-install
  confirmation step (target store's own embedded session; the invite URL query
  parameter alone grants nothing).
- Both `connect-store` actions (stores + dashboard) now create invites, never
  pending `Store` rows. `ensureStore` no longer has any path that binds a
  store to another merchant via a pending record; independent installs default
  to their own shop-anchored partition.
- Tests: `app/lib/workpackage-b.test.ts` (route-level, synthetic tenants
  Alice/Bob): cross-merchant disconnect/recalc blocked, in-fleet flows, invite
  creation (hash only), invalid/replayed/expired/target-mismatch/conflict
  confirmations, consume-once race, independent install outside the requester
  fleet. `app/lib/partition.test.ts` updated with B2 expectations.

## Feature flag / owner decisions

- No feature flag is required for the NEW flow: cross-store membership now
  only comes from a confirmed invite, so multi-store is not "silently claimed" —
  it is enforced server-side and covered by tests.
- **Owner review required (legacy data):** `Store` rows with `merchantOrgId`
  created by the OLD reservation flow may represent squatted reservations
  (requester's org on a domain the requester never had access to). The B2
  predicate still shows such legacy rows to the reserver for continuity. Audit
  existing rows against actual authorized installations and quarantine/delete
  ambiguous ones manually — no bulk deletion was performed.
- **Real-browser verification outstanding:** connect A→A2 with two dev stores
  (invite → install → confirm → appears in fleet), reload/fresh-session
  behavior, and plan-cap behavior after membership. Do not mark review
  requirement for tenant isolation resolved until that matrix passes.

## Commits

1. `1159d44` — B1 helper + wiring + scoping mismatch fix
2. `53f5647` — B2 `StoreConnectionInvite` model + new-table-only migration
3. `c003253` — B2 invite service + confirmation route + connect-action rewiring
4. (this commit) — B tests, partition test updates, this document
