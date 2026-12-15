"""Check test-basic order count + webhook registration state (unattended-safe)."""
import json, sqlite3, subprocess, urllib.request

DB = "/home/hermes/projects/multistore-metrics/prisma/dev.sqlite"
c = sqlite3.connect(DB)
tok = c.execute(
    "SELECT accessToken FROM Session WHERE shop='test-store-basic-ajkorlqy.myshopify.com'"
).fetchone()[0]

r = subprocess.run(
    ["curl", "-s", "--max-time", "15",
     "https://test-store-basic-ajkorlqy.myshopify.com/admin/api/2026-10/orders/count.json?status=any",
     "-H", f"X-Shopify-Access-Token: {tok}"],
    capture_output=True, text=True)
print("order count:", r.stdout.strip())

# webhook registrations for this shop (via API)
r2 = subprocess.run(
    ["curl", "-s", "--max-time", "15",
     "https://test-store-basic-ajkorlqy.myshopify.com/admin/api/2026-10/webhooks.json",
     "-H", f"X-Shopify-Access-Token: {tok}"],
    capture_output=True, text=True)
try:
    hooks = json.loads(r2.stdout).get("webhooks", [])
    print("registered webhooks:", len(hooks))
    for h in hooks[:6]:
        print("  -", h.get("topic"), "->", h.get("address", "")[:70])
except Exception as e:
    print("webhook parse err:", e, r2.stdout[:120])
