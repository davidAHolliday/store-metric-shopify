"""Exchange Demo Seeder client credentials for an admin API access token.

Client-credentials grant (Dev Dashboard apps): POST to the store's OAuth
token endpoint with grant_type=client_credentials. The resulting token
carries the scopes granted to the app installation (write_products,
write_orders for Demo Seeder).
"""
import json
import subprocess
import sys

CLIENT_ID = "437323b4827c95ce8a4cc66a2611fe05"
import os
CLIENT_SECRET = os.environ.get("DEMO_SEEDER_CLIENT_SECRET", "")

SHOPS = [
    "test-store-basic-ajkorlqy.myshopify.com",
    "putaway-api-preview-test.myshopify.com",
]

def get_token(shop):
    r = subprocess.run(["curl", "-s", "--max-time", "20", "-X", "POST",
        f"https://{shop}/admin/oauth/access_token",
        "-H", "Content-Type: application/json",
        "-d", json.dumps({
            "client_id": CLIENT_ID,
            "client_secret": CLIENT_SECRET,
            "grant_type": "client_credentials",
        })], capture_output=True, text=True)
    try:
        d = json.loads(r.stdout)
        return d.get("access_token"), d.get("scope", ""), d
    except Exception:
        return None, "", {"_raw": r.stdout[:200]}

if __name__ == "__main__":
    out = {}
    for shop in SHOPS:
        tok, scope, raw = get_token(shop)
        if tok:
            print(f"OK {shop}: token={tok[:18]}... scope={scope}")
            out[shop] = tok
        else:
            print(f"FAIL {shop}: {json.dumps(raw)[:200]}")
    if "--save" in sys.argv:
        with open("/home/hermes/projects/multistore-metrics/scripts/demo_tokens.json", "w") as f:
            json.dump(out, f, indent=2)
        print("saved -> scripts/demo_tokens.json")
