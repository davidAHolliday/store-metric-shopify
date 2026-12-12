#!/usr/bin/env python3
"""Final owner-facing dashboard sanity: seeded numbers visible, no banner data."""
import json
import urllib.request

req = urllib.request.Request(
    "http://localhost:6833/app?shop=research-engine.myshopify.com&_data=routes%2Fapp._index",
    headers={"User-Agent": "Mozilla/5.0 Chrome/126"})
with urllib.request.urlopen(req, timeout=60) as r:
    d = json.loads(r.read())

print("consolidated:", json.dumps(d["consolidated"]))
print("planInfo    :", json.dumps(d["planInfo"]))
print("bootstrapErr:", d["bootstrapErrors"])
stores = [(sv["shop"], sv["summary"]["orders"]) for sv in d["storeViews"]]
print("stores      :", stores)
