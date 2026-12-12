#!/usr/bin/env python3
"""Seed store #3 (test-store-basic-ajkorlqy — its OWN merchant org, isolated)
with a modest 14-day dataset. Kept small: this store exists to prove partition
isolation, not to populate the anchor dashboard."""
import base64, hashlib, hmac, json, os, random, ssl, time, urllib.request, uuid
from datetime import datetime, timedelta, timezone

BASE = "https://" + open("/tmp/mm_tunnel_host").read().strip()
ENV = {}
for line in open(os.path.expanduser("~/projects/multistore-metrics/.env")):
    line = line.strip()
    if line and "=" in line and not line.startswith("#"):
        k, _, v = line.partition("=")
        ENV[k] = v
SECRET = ENV["SHOPIFY_MM_SECRET"].encode()
SHOP = "test-store-basic-ajkorlqy.myshopify.com"
CTX = ssl.create_default_context()
random.seed(333)

TAGS = ["island-store", "test-merchant", "qa"]

def send(topic, path, payload, webhook_id):
    body = json.dumps(payload).encode()
    sig = base64.b64encode(hmac.new(SECRET, body, hashlib.sha256).digest()).decode()
    req = urllib.request.Request(BASE + path, data=body, method="POST")
    for hk, hv in [
        ("X-Shopify-Topic", topic), ("X-Shopify-Shop-Domain", SHOP),
        ("X-Shopify-Api-Version", "2026-10"), ("X-Shopify-Webhook-Id", webhook_id),
        ("X-Shopify-Hmac-Sha256", sig), ("User-Agent", "Shopify-Webhooks/1.0"),
    ]:
        req.add_header(hk, hv)
    try:
        with urllib.request.urlopen(req, context=CTX, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code

today = datetime.now(timezone.utc)
created = updated = refunded = 0
for i in range(14):
    oid = 930000000 + i
    placed = today - timedelta(days=random.randint(0, 13), hours=random.randint(0, 23))
    units = random.randint(1, 3)
    gross = round(random.uniform(18, 95), 2)
    tags = random.sample(TAGS, k=random.randint(1, 2))
    order = {
        "id": oid, "created_at": placed.isoformat(), "updated_at": placed.isoformat(),
        "total_price": f"{gross:.2f}", "currency": "USD",
        "tags": ",".join(tags), "test": False, "cancelled_at": None,
        "line_items": [{"quantity": 1}] * units, "refunds": [],
    }
    if send("orders/create", "/webhooks/orders/create", order, str(uuid.uuid4())) == 200:
        created += 1
    time.sleep(0.2)

    if random.random() < 0.25:
        upd = dict(order)
        upd["updated_at"] = (placed + timedelta(hours=4)).isoformat()
        if send("orders/updated", "/webhooks/orders/update", upd, str(uuid.uuid4())) == 200:
            updated += 1
        time.sleep(0.2)

    if random.random() < 0.12:
        rp = {"order_id": oid, "refund": {"id": 850000 + oid,
            "admin_graphql_api_id": f"gid://shopify/Refund/{850000+oid}",
            "transactions": [{"kind":"refund","status":"success","amount":f"{round(gross*0.08,2):.2f}"}]}}
        if send("refunds/create", "/webhooks/refunds/create", rp, str(uuid.uuid4())) == 200:
            refunded += 1
        time.sleep(0.2)

print(f"store3 seeded: {created} created | {updated} updated | {refunded} refunds")
