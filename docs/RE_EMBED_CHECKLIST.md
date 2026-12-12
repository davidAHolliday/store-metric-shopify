# RE_EMBED_CHECKLIST.md — restoring embedded mode after re-consent

**STATUS: documentation only — DO NOT EXECUTE until Rob completes the OAuth
re-consent flow** (the whole reason we're standalone: token-exchange silently
kept pre-existing scope grants, so the newly-added `read_orders` scope and the
Protected Customer Data approval never reached the merchant — see commit
notes on `unstable_newEmbeddedAuthStrategy` disabling, and M3 context).

Current runtime contract (until flipped):

- `MM_EMBEDDED=0` everywhere (systemd unit, `.env`, manual launches).
- `app/routes/app.tsx`: `isEmbeddedApp = process.env.MM_EMBEDDED === "1"`.
- `app/shopify.server.ts`: `isEmbeddedApp: process.env.MM_EMBEDDED === "1"`,
  `future.unstable_newEmbeddedAuthStrategy` COMMENTED OUT, `distribution:
  AppStore`, classic OAuth (authorization-code) in use.
- `shopify.app.toml`: `embedded = true` is already set at the Shopify-platform
  level — the divergence below is deliberate and must END with this checklist.

---

## Phase 0 — prerequisites (Rob)

1. Confirm the merchant granted the CURRENT scope set in a fresh consent:
   open the app from a store admin, complete the OAuth grant, and verify in
   the DB: `SELECT id, scope FROM Session ORDER BY id DESC LIMIT 1;`
   → must include `read_orders` (and `read_products`). Scope parity is what
   classic OAuth could NOT achieve before; if the consent still shows an
   outdated scope list on the approve screen, STOP — re-publish app config
   (`npx shopify app deploy`) so the requested scopes include everything.
2. Confirm the protected-customer-data approval state in the Partner
   dashboard (Protect customers' data section) reads Approved/Granted.
3. Back up: `cp prisma/dev.sqlite prisma/dev.sqlite.pre-embed-backup`
   (sessions carry token-exchange artifacts; reversible rollback insurance).
4. Announce freeze: merchants will see one forced reload while flags flip.

## Phase 1 — code flip (single commit, revertible)

`app/shopify.server.ts`:

```ts
future: {
  unstable_newEmbeddedAuthStrategy: true,   // restore (remove comment guards)
  expiringOfflineAccessTokens: true,
},
```

`app/routes/app.tsx` — nothing to change (already reads `MM_EMBEDDED===1`),
nor `shopify.server.ts` `isEmbeddedApp:` (already env-driven).

`.env` / systemd unit / shell launcher:

```
MM_EMBEDDED=1
```

`shopify.app.toml` already `embedded = true` — verify no redirect drift:

```
npx shopify app deploy          # pushes config incl. redirect_urls
```

Loop-breaker (`authenticateStandaloneAdmin`) becomes a pass-through in
embedded mode (it calls `authenticate.admin(request)` directly, line 1 of the
wrapper) — no code change needed, but KEEP the wrapper: standalone escape-hatch
tools (headless probes, perf script) still call it. Remove the standalone
branch ONLY in a later, separate cleanup commit once embedded mode has soaked.

## Phase 2 — verification gate (ALL must pass, or revert)

1. `npm run build && npx tsc` clean; `npx vitest run` ≥ 100 passing.
2. From a REAL store admin: app loads in the admin iframe WITHOUT the
   /auth⇄/app bounce loop (M2.4 history repeats itself if scope parity
   wasn't achieved in Phase 0 — if it loops, revert to standalone, redo
   Phase 0, never fight it with env toggles).
3. Session-token flow: dashboard fires `sessionToken`-authenticated fetches
   (network tab: `Authorization: Bearer …` on `_data` requests, not cookies).
4. Billing page loads embedded; hosted picker CTA still completes
   (`?returned=1` reconcile lands — see M3.10 notes).
5. Webhooks deliver: `SELECT * FROM WebhookReceipt ORDER BY receivedAt DESC
   LIMIT 3;` shows fresh rows after a test order.
6. `scripts/banner_probe.py` == zero banners; CSV export via fetch-blob works
   in-iframe; public routes (`/privacy`, `/terms`, `/widget/:id`,
   `/digest/run?secret=…`) unaffected (they never touch admin auth).
7. 48-hour soak: no increase in standalone-auth log lines (they indicate
   fallback activations, which embedded mode should make rare/impossible).

## Phase 3 — bookkeeping

- Delete the M2.4/M3 era "temporarily disabled" comments + this file, fold
  any surviving wisdom into `docs/CODE_REVIEW_GUIDE.md`.
- Update `docs/RUNBOOK_SERVICES.md` §6 ("do not enable embedded mode" bullet).
- Commit style: `M5: re-embed (unstable_newEmbeddedAuthStrategy restored…)`.

## Rollback (any gate failure)

```bash
git revert <phase-1-commit>
sed -i 's/^MM_EMBEDDED=1/MM_EMBEDDED=0/' .env   # + systemd unit if already installed
sudo systemctl restart multistore-metrics
```
Sessions may be in token-exchange shape post-flip; if odd auth states linger,
purge only ONLINE session rows: `DELETE FROM Session WHERE isOnline = 1;`
(offline rows regenerate on next standalone visit; never bulk-delete Session.)
