#!/usr/bin/env python3
"""Live Partner-API verification: query our app's subscribers, find research-engine, print its plan."""
import json, os, urllib.request

ENV = {}
for line in open(os.path.expanduser("~/projects/multistore-metrics/.env")):
    line = line.strip()
    if line and "=" in line and not line.startswith("#"):
        k, _, v = line.partition("=")
        ENV[k] = v.strip().strip('"')

ORG = ENV.get("PARTNER_ORG_ID", "239568922")
TOKEN = ENV.get("PARTNER_ACCESS_TOKEN", "")
APP_GID = f"gid://partners/App/{ENV.get('PARTNER_APP_ID_NUMERIC','459163992065')}"

query = """
query($appId: ID!) {
  app(id: $appId) {
    id
    subscribers(first: 50) {
      edges {
        node {
          shop { domain }
          status
          test
          plan { name }
        }
      }
    }
  }
}"""

req = urllib.request.Request(
    "https://partners.shopify.com/api/graphql",
    data=json.dumps({"query": query, "variables": {"appId": APP_GID}}).encode(),
    method="POST",
    headers={"Content-Type": "application/json",
             "Authorization": f"Token token={TOKEN},org_id={ORG}"},
)
try:
    with urllib.request.urlopen(req, timeout=30) as r:
        j = json.loads(r.read())
except urllib.error.HTTPError as e:
    print("HTTP", e.code, e.read().decode()[:300]); raise SystemExit

errs = j.get("errors")
if errs:
    print("GraphQL errors:", json.dumps(errs)[:300]); raise SystemExit

edges = j["data"]["app"]["subscribers"]["edges"]
print(f"subscribers found: {len(edges)}")
want = "research-engine.myshopify.com"
found = False
for e in edges:
    n = e["node"]
    dom = n["shop"]["domain"]
    print(f"  {dom:45s} status={n['status']:10s} test={n.get('test')} plan={n['plan']['name'] if n['plan'] else None}")
    if dom == want: found = True
print("RESULT:", "research-engine VERIFIED via Partner API" if found else "research-engine NOT in subscriber list")
