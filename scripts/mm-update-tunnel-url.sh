#!/usr/bin/env bash
# mm-update-tunnel-url — chase the CURRENT quick-tunnel hostname into repo config.
#
# cloudflared quick tunnels print their assigned https://<uuid>.trycloudflare.com
# shortly after start. This helper polls the cloudflared unit's journal for it
# and, when the URL CHANGED, stamps it into:
#   .env              -> SHOPIFY_APP_URL=...
#   shopify.app.toml  -> application_url + auth.redirect_urls (+ asset_base_url)
# The app then re-registers webhooks at the new address lazily (loader
# ensureWebhooks self-heal), so no manual action is required after rotation.
#
# Exits 0 once the recorded URL matches the live one; nonzero on timeout.
set -euo pipefail

REPO="${MM_REPO_DIR:-/home/hermes/projects/multistore-metrics}"
UNIT="${MM_TUNNEL_UNIT:-cloudflared-quicktunnel.service}"
TRIES="${MM_URL_TRIES:-30}"
SLEEP="${MM_URL_SLEEP:-2}"

url=""
for _ in $(seq 1 "$TRIES"); do
  url="$(journalctl -u "$UNIT" --since '5 minutes ago' --no-pager -o cat 2>/dev/null \
        | grep -oE 'https://[a-z0-9-]+\.trycloudflare\.com' | tail -n1 || true)"
  [ -n "$url" ] && break
  sleep "$SLEEP"
done
[ -n "$url" ] || { echo "mm-update-tunnel-url: no trycloudflare URL found in journal" >&2; exit 1; }

current="$(sed -n 's/^SHOPIFY_APP_URL=//p' "$REPO/.env" | head -n1 || true)"
if [ "$current" = "$url" ]; then
  echo "mm-update-tunnel-url: URL unchanged ($url)"
  exit 0
fi

sed -i "s|^SHOPIFY_APP_URL=.*|SHOPIFY_APP_URL=${url}|" "$REPO/.env"
sed -i -E "s|https://[a-z0-9-]+\\.trycloudflare\\.com|${url}|g" "$REPO/shopify.app.toml"
echo "mm-update-tunnel-url: updated SHOPIFY_APP_URL -> ${url}"
