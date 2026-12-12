# Code review guide — MultiStore Metrics (dev)

## Where the code lives
VM path: `/home/hermes/projects/multistore-metrics` (Git repo, branch `master`, ~2.7k LOC of app code, 36 TS/TSX files).

## Ways to review (pick per mood)

### A. On the VM directly (SSH'd as root already)
```bash
su - hermes -c 'cd ~/projects/multistore-metrics && git log --oneline'
su - hermes -c 'cd ~/projects/multistore-metrics && less app/routes/app.billing.tsx'
# or browse with the VNC chrome: file:///home/hermes/projects/multistore-metrics/
```
Editors available on VM: nano/vim as root; hermes has no editor UI beyond CLI.

### B. On YOUR laptop (recommended for comfort)
Two options:
1. **GitHub/GitLab (best):** if you create an empty private repo and give me a push URL/token, I push the repo — then you review via web UI with diffs per commit. Ask me and I'll prep the remote (needs your repo URL + a fine-grained token, or you add my SSH key).
2. **SFTP/rsync from the VM:** from your PowerShell:
   `scp -r root@186.242.215.83:/home/hermes/projects/multistore-metrics ~/Downloads/msm-code`
   (heavy: includes node_modules; better: `scp` just the `app/` + `prisma/` + root configs, ~40 files)

### C. Reading key files right now (per-area guide)
- `shopify.app.toml` — app identity, scopes, webhook topics (the config that fought us)
- `app/shopify.server.ts` — auth wrapper, loop-breaker, standalone logic, billing sync import
- `app/routes/app._index.tsx` — dashboard: loader (plan self-heal M3.9 lives here), filters, consolidation, export buttons
- `app/routes/app.billing.tsx` — plan cards + hosted-picker CTAs (M3.2)
- `app/routes/app.stores.tsx` — connect flow + merchant-org scoping
- `app/lib/aggregation.ts` — the math: summation, tag gates, hourly rollups, currency ledgers
- `app/lib/billing.server.ts` + `billing.ts` — plan machine, fleet entitlement (M3.4), gates
- `app/lib/ingest.server.ts` — webhook ingestion, dedupe, refunds, backfill/reconcile, webhook registry doctrine
- `prisma/migrations/` — schema evolution incl. M3 partitioning
- `scripts/` — the QA arsenal (verify_scope, banner_probe, simulate_webhooks, seeders, tracers)

## Review etiquette notes
- Every milestone is a commit with a message naming the QA trigger (several are yours: "Rob's QA").
- `git show <hash>` shows any fix; `git log --oneline` is the nightly history.
- Commits: 8ad0735 (M1) → 92a521e (M1.1) → cf49238 (M2) → a2c3605…8cd7d50 (M3.x).
- The repo intentionally excludes node_modules; a fresh clone runs `npm ci && npm run build`.
