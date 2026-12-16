"""Exchange Demo Seeder credentials for research-engine token (one-off)."""
import json
import subprocess

CID = "437323b4827c95ce8a4cc66a2611fe05"
SECRET = ""
for line in open("/home/hermes/projects/multistore-metrics/.env"):
    if line.startswith("DEMO_SEEDER_CLIENT_SECRET="):
        SECRET = line.strip().split("=", 1)[1]

shop = "research-engine.myshopify.com"
r = subprocess.run(["curl", "-s", "--max-time", "20", "-X", "POST",
    f"https://{shop}/admin/oauth/access_token",
    "-H", "Content-Type: application/json",
    "-d", json.dumps({"client_id": CID, "client_secret": SECRET,
                      "grant_type": "client_credentials"})],
    capture_output=True, text=True)
d = json.loads(r.stdout)
tok = d.get("access_token")
if tok:
    print("OK scope:", d.get("scope"))
    # save into demo_tokens.json
    p = "/home/hermes/projects/multistore-metrics/scripts/demo_tokens.json"
    data = json.load(open(p))
    data[shop] = tok
    json.dump(data, open(p, "w"), indent=2)
    print("saved to demo_tokens.json")
else:
    print("FAIL:", r.stdout[:200])
