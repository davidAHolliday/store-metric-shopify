#!/usr/bin/env bash
# install-services.sh — root installer for the MultiStore Metrics systemd units.
#
# WHAT IT DOES
#   1. Installs the cloudflared binary (/usr/local/bin) if missing.
#   2. Renders multistore-metrics.service + cloudflared-quicktunnel.service
#      from scripts/systemd/*.service.in (repo dir / run-user / node / cfd path).
#   3. Enables + starts BOTH units; app lands on :6833 (MM_EMBEDDED=0).
#   4. Prints service status.
#
# RUN AS ROOT:  sudo bash scripts/install-services.sh
# Idempotent: safe to re-run (unit files are regenerated in place).
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_DIR="$(dirname "$SCRIPT_DIR")"

# --- run-as user (owner of the repo checkout) ---------------------------------
RUN_USER="${SUDO_USER:-$(stat -c '%U' "$REPO_DIR")}"
[ "$RUN_USER" != "root" ] || RUN_USER="hermes"   # sandbox fallback; override: RUN_USER=x

# --- toolchain paths -----------------------------------------------------------
NODE_BIN="$(command -v node || true)"
[ -n "$NODE_BIN" ] || { echo "ERROR: node not found on PATH (need >= 20.19)." >&2; exit 1; }
NODE_VERSION="$("$NODE_BIN" -v)"
NODE_MAJOR="${NODE_VERSION#v}"; NODE_MAJOR="${NODE_MAJOR%%.*}"
[ "$NODE_MAJOR" -ge 20 ] || { echo "ERROR: node >= 20.19 required, found ${NODE_VERSION}." >&2; exit 1; }

CFD_BIN="$(command -v cloudflared || true)"
if [ -z "$CFD_BIN" ]; then
  if [ -x /tmp/cloudflared ]; then
    install -m 0755 /tmp/cloudflared /usr/local/bin/cloudflared
  else
    # Debian/Ubuntu amd64/arm64 official deb; swap arch as needed.
    ARCH="$(uname -m)"; case "$ARCH" in
      x86_64) CF_ARCH="amd64" ;;
      aarch64) CF_ARCH="arm64" ;;
      *) CF_ARCH="amd64" ;;
    esac
    curl -fsSL -o /tmp/cloudflared.deb "https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-linux-${CF_ARCH}.deb"
    dpkg -i /tmp/cloudflared.deb >/dev/null
  fi
  CFD_BIN="$(command -v cloudflared)"
fi

UPDATE_SCRIPT="/usr/local/bin/mm-update-tunnel-url"
install -m 0755 "$SCRIPT_DIR/mm-update-tunnel-url.sh" "$UPDATE_SCRIPT"

[ -f "$REPO_DIR/build/server/index.js" ] || {
  echo "NOTE: build/ missing — running npm run build as $RUN_USER first..."
  sudo -u "$RUN_USER" bash -lc "cd '$REPO_DIR' && npm run build"
}

# --- render units ---------------------------------------------------------------
render() {
  local in="$1" out="$2"
  sed -e "s|__REPO_DIR__|$REPO_DIR|g" \
      -e "s|__RUN_USER__|$RUN_USER|g" \
      -e "s|__NODE_BIN__|$NODE_BIN|g" \
      -e "s|__CFD_BIN__|$CFD_BIN|g" \
      -e "s|__UPDATE_SCRIPT__|$UPDATE_SCRIPT|g" \
      "$SCRIPT_DIR/systemd/$in" > "$out"
}
render multistore-metrics.service.in      /etc/systemd/system/multistore-metrics.service
render cloudflared-quicktunnel.service.in /etc/systemd/system/cloudflared-quicktunnel.service

systemctl daemon-reload
systemctl enable --now multistore-metrics.service
systemctl enable --now cloudflared-quicktunnel.service

echo
echo "== Installed =="
systemctl --no-pager --lines=3 status multistore-metrics.service || true
systemctl --no-pager --lines=3 status cloudflared-quicktunnel.service || true
echo
echo "Live URL:      grep SHOPIFY_APP_URL $REPO_DIR/.env"
echo "App health:    curl -s -o /dev/null -w '%{http_code}' http://localhost:6833/"
