# MultiStore Metrics (dev) — Shopify embedded app

Milestone **M1** of Project WarmStart (Play 4): repo scaffold + embedded
session-token OAuth against the dev store. Dashboard features (consolidated
multi-store cards, custom date ranges, tag filters) are **M2** — not built yet.
Spec of record: `/home/hermes/money-missions/warmstart_mvp_spec.md`.
Roadmap: M1 scaffold+OAuth → M2 single-store dashboard → M3 multi-store +
billing → M4 reconciliation/widget/QA.

Built on the Shopify Remix embedded app template (Node/TypeScript, Remix,
Polaris, App Bridge; `@shopify/shopify-app-remix` session-token auth — no
legacy cookies) with Prisma/SQLite session storage.

## Configuration

Secrets are env-only, never hardcoded or committed:

| Variable | Value / purpose |
|---|---|
| `SHOPIFY_MM_CLIENT_ID` | Partner app client ID: `f16765ee100f95f1995e1bf16949923b` |
| `SHOPIFY_MM_SECRET` | Partner app client secret (**never commit**) |
| `SHOPIFY_MM_DEV_STORE` | `research-engine.myshopify.com` |
| `SHOPIFY_APP_URL` | `http://localhost:6833` |
| `PORT` | `6833` (local server) |
| `SCOPES` | `read_orders,read_products` (must match the Partner app) |

Copy `.env.example` → `.env` and fill it in (canonical values live in the
operator's `~/.hermes/.env`; `.env` is gitignored). Loaded via `dotenv`
from `app/shopify.server.ts`, so both `vite` dev and `remix-serve` picks it up.

Other pinned config (`shopify.app.toml`):

- Redirect URI: `http://localhost:6833/auth/callback` (library derives it from `SHOPIFY_APP_URL` + `/auth` prefix)
- Admin API version: `2026-10`
- Embedded: yes (App Bridge session tokens)

## Run

```bash
npm install
npm run setup             # prisma generate + migrate deploy -> prisma/dev.sqlite
npm run build
PORT=6833 npm run start:local   # boots on port 6833 without Shopify CLI login
```

Install against the dev store: open

```
http://localhost:6833/auth?shop=research-engine.myshopify.com
```

which 302s to the store's `/admin/oauth/authorize` with the registered
redirect URI; approving consent completes the exchange in `/auth/callback`
and the offline session lands in SQLite.

Shopify CLI alternative:

```bash
npx @shopify/cli@latest auth login   # once; interactive
npm run dev                          # shopify app dev on port 6833
```

(CLI dev needs Partner-account login, so headless environments should use
`npm run start:local`.)

## Smoke test (M1 acceptance)

```bash
curl -sI http://localhost:6833/                 # 200/302 — server boots
curl -si "http://localhost:6833/auth?shop=research-engine.myshopify.com" | head -8
#   302 Location: https://research-engine.myshopify.com/admin/oauth/authorize?client_id=f16765ee100f95f1995e1bf16949923b&...
curl -sI "http://localhost:6833/auth/callback?shop=research-engine.myshopify.com"
#   route responds (redirects back to /auth when called without a valid code/state)
```

## Layout

- `shopify.app.toml` — app config (client ID, URLs, scopes, 2026-10); no secrets
- `app/shopify.server.ts` — OAuth/session setup; validates + reads `SHOPIFY_MM_*`
- `app/routes/auth.*` — `/auth` begin, `/auth/callback`, `/auth/login`
- `app/routes/webhooks.app.*` — app/uninstalled, app/scopes_update (HMAC-verified by the library)
- `app/routes/app._index.tsx` — M1 placeholder embedded home
- `prisma/` — Session model + migration
