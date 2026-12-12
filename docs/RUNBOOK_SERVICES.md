# Services Runbook — MultiStore Metrics (M4)

Ops manual for the :6833 standalone deployment (app + tunnel as systemd units).
Written for Rob; every command below is run as root on the host
(`ssh root@186.242.215.83`) unless noted.

---

## 1. Install (one command)

```bash
sudo bash /home/hermes/projects/multistore-metrics/scripts/install-services.sh
```

The script is idempotent and:

- puts `cloudflared` at `/usr/local/bin/cloudflared` (copies the vetted `/tmp/cloudflared`,
  downloads the official release if absent),
- renders `/etc/systemd/system/multistore-metrics.service` +
  `/etc/systemd/system/cloudflared-quicktunnel.service` from
  `scripts/systemd/*.service.in` (repo path, run-user, node binary interpolated),
- installs `/usr/local/bin/mm-update-tunnel-url`,
- `systemctl enable --now` both units.

Result: app on `:6833` with `MM_EMBEDDED=0`, `Restart=always`, secrets from
repo `.env` (`EnvironmentFile`) with `PORT/MM_EMBEDDED/NODE_ENV` pinned by the
unit (unit wins over `.env` on purpose).

## 2. Everyday commands

```bash
systemctl status multistore-metrics          # app
journalctl -u multistore-metrics -f          # app logs (syslog id: multistore-metrics)
systemctl restart multistore-metrics         # apply new build: cd repo && npm run build first
systemctl status cloudflared-quicktunnel     # tunnel
journalctl -u cloudflared-quicktunnel -n 20  # shows the live https://*.trycloudflare.com URL
curl -s -o /dev/null -w '%{http_code}\n' http://localhost:6833/   # expect 200/302
```

Build-deploy cycle (non-root):

```bash
cd /home/hermes/projects/multistore-metrics && npm run build
sudo systemctl restart multistore-metrics
```

(DO NOT restart `cloudflared-quicktunnel` casually — see §3.)

## 3. Tunnel: current scheme + upgrade path (decision record)

**Verdict (2026-12-12, M4):** quick tunnel, supervised, for now.

- A NAMED tunnel requires `cloudflared tunnel login`, which needs a one-time
  interactive Cloudflare-dashboard authorization in a browser where Rob is
  signed in. Automated attempts hit the dash login/bot wall — no credentials
  available to the agent. Doc'd here; upgrade is ~10 min when Rob has 10 min.
- Consequence: the URL `https://diamond-centuries-joel-singh.trycloudflare.com`
  lives as long as the tunnel PROCESS lives. It survives app redeploys and
  reboots as long as the systemd unit starts once and keeps the connection
  (quick tunnels are long-lived while the process runs; the random URL is only
  reassigned when the process exits). **Never leave a lingering stray**
  `cloudflared` grabbing the port; the unit manages the sole instance.
- If the tunnel DOES restart and rotate the URL,
  `ExecStartPost=mm-update-tunnel-url` chases the new `*.trycloudflare.com`
  hostname into `.env` (`SHOPIFY_APP_URL`) and `shopify.app.toml`
  (`application_url` + redirects). The dashboard loader then self-heals webhook
  registration to the new address on first visit. One caveat: while rotated,
  revisit any store admin → app once so that loader pass fires.

### Named tunnel upgrade (~10 min, browser needed once)

```bash
# 1. one-time auth (opens a URL; click your zone in a browser where you are logged into Cloudflare)
cloudflared tunnel login                      # writes /root/.cloudflared/cert.pem
# 2. create + route the tunnel (pick a hostname on a zone you control)
cloudflared tunnel create multistore-metrics  # -> /root/.cloudflared/<UUID>.json
cloudflared tunnel route dns multistore-metrics metrics.YOURDOMAIN.com
# 3. config
cat > /root/.cloudflared/config.yml <<EOF
tunnel: multistore-metrics
credentials-file: /root/.cloudflared/__UUID__.json
ingress:
  - hostname: metrics.YOURDOMAIN.com
    service: http://localhost:6833
  - service: http_status:404
EOF
# 4. service (supersedes the quick-tunnel unit)
cloudflared service install                   # installs/configures a managed unit
systemctl disable --now cloudflared-quicktunnel.service
# 5. point the app at the permanent URL, rebuild nothing (runtime reads env)
sed -i 's|^SHOPIFY_APP_URL=.*|SHOPIFY_APP_URL=https://metrics.YOURDOMAIN.com|' \
  /home/hermes/projects/multistore-metrics/.env
sed -i -E 's|https://[a-z0-9-]+\.trycloudflare\.com|https://metrics.YOURDOMAIN.com|g' \
  /home/hermes/projects/multistore-metrics/shopify.app.toml
systemctl restart multistore-metrics
# 6. redeploy shopify config so redirect_urls match:  npx shopify app deploy
#    (Non-interactive: the URL change only adds the new callback; keep old one too.)
```

Then dashboard/loads/webhooks all ride the permanent DNS name; reboots are a
non-event. Until that happens, treat §3 above as the operating contract.

## 4. Daily digest cron (Scale feature)

`MM_DIGEST_SECRET` gates `GET /digest/run?secret=...` (top-level route, not
behind admin auth). Wire a cron as root:

```bash
crontab -e
# 06:05 server-local time daily:
5 6 * * * curl -fsS "http://localhost:6833/digest/run?secret=$(grep '^MM_DIGEST_SECRET=' /home/hermes/projects/multistore-metrics/.env | cut -d= -f2-)" >> /var/log/mm-digest.log 2>&1
```

Manual dry-run (no email if no mail keys): append `&dry_run=1` — returns the
rendered HTML, stores a `DigestRun` row, sends nothing.

Mail transport precedence (first configured wins; none → HTML-only + DigestRun
status `SKIPPED_NO_TRANSPORT`):
1. `RESEND_API_KEY`  → POST https://api.resend.com/emails
2. `MAILGUN_API_KEY` + `MAILGUN_DOMAIN`(+optional `MAILGUN_EU=1`) → Mailgun messages API
3. none → render-only

Destination: `MM_DIGEST_TO` (comma-separated), default `dochollidaymedia@gmail.com`.
From: `MM_DIGEST_FROM` or default `digest@updates.multistore-metrics.app`
(with Mailgun must be a @MAILGUN_DOMAIN sender).

## 5. Failure playbook

Local (non-root, dev box) restart helper — used throughout M4:

```bash
bash scripts/restart_local.sh          # build + restart :6833 with .env
bash scripts/restart_local.sh --nobuild
python3 scripts/perf_dashboard.py --runs 12   # p50/p95 of the dashboard loader
```

Operational gotchas learned while profiling (M4.5):

- `remix-serve` does NOT read `.env`. Manual launches MUST load it:
  `node --env-file=.env node_modules/@remix-run/serve/dist/cli.js ./build/server/index.js`
  (the systemd unit's `EnvironmentFile=` already covers the service path).
  Without Shopify secrets the app degraded to auth-bounce/heap-runway (OOM).
- Shopify SDK **rejects non-browser User-Agents with HTTP 410** (`respondToBotRequest`).
  Headless probes (curl, monitors) MUST send a browser UA or they see phantom
  410s on perfectly healthy routes.
- Offline OAuth tokens EXPIRE (`expiringOfflineAccessTokens: true`). A store
  whose `Session.expires` has passed bounces to `/admin/oauth/authorize` on
  the loop-breaker's doorstep BY DESIGN — re-open the app from that store's
  admin to refresh. Don't confuse this with an outage.

| Symptom | First move |
| --- | --- |
| :6833 down | `systemctl status multistore-metrics` → `journalctl -u multistore-metrics -n 100` |
| Tunnel URL dead externally | `journalctl -u cloudflared-quicktunnel -n 20`; if a NEW url appears and `.env` wasn't stamped, run `sudo /usr/local/bin/mm-update-tunnel-url` manually |
| Wrong plan showing | loader self-heals ≤10 min; or hard-open app from admin (`?returned=1` forces immediate reconcile) |
| Digest silent | check `/var/log/mm-digest.log`, then `curl 'http://localhost:6833/digest/run?secret=…&dry_run=1'` |
| Disk full from sqlite WAL | normal; DB is tiny (<50 MB), don't vacuum manually |

## 6. What root should NOT do

- Do not `kill`/restart the tunnel casually (URL rotation, §3).
- Do not enable embedded mode: keep `MM_EMBEDDED=0` until re-consent lands
  (see `docs/RE_EMBED_CHECKLIST.md` for the flip procedure).
- Do not edit `.env` values in place while services run AND a tunnel rotation
  may be in-flight — rotation rewrites only `SHOPIFY_APP_URL`.
