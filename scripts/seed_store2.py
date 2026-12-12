#!/usr/bin/env python3
"""Seed the 2nd store (putaway-api-preview-test) with its own 30-day dataset — EUR-heavy profile."""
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
SHOP = "putaway-api-preview-test.myshopify.com"
CTX = ssl.create_default_context()
random.seed(77)

TAGS = ["restock", "vip", "bulk", "preview", "sample"]

def send(topic, path, payload, webhook_id):
    body = json.dumps(payload).encode()
    sig = base64.b64encode(hmac.new(SECRET, body, hashlib.sha256).digest()).decode()
    req = urllib.request.Request(BASE + path, data=body, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("X-Shopify-Topic", topic)
    req.add_header("X-Shopify-Shop-Domain", SHOP)
    req.add_header("X-Shopify-Api-Version", "2026-10")
    req.add_header("X-Shopify-Webhook-Id", webhook_id)
    req.add_header("X-Shopify-Hmac-Sha256", sig)
    req.add_header("User-Agent", "Shopify-Webhooks/1.0")
    try:
        with urllib.request.urlopen(req, context=CTX, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code

today = datetime.now(timezone.utc)
n_created = n_upd = n_ref = 0
for i in range(30):
    oid = 920000000 + i
    placed = today - timedelta(days=random.randint(0, 29), hours=random.randint(0, 23))
    units = random.randint(2, 9)                      # putaway = warehouse profile, bulk carts
    unit_price = round(random.uniform(30, 140), 2)
    gross = round(unit_price * units, 2)
    ccy = random.choice(["EUR", "EUR", "GBP"])        # EU-heavy store
    tags = random.sample(TAGS, k=random.randint(0, 2))
    cancelled = random.random() < 0.05

    order = {
        "id": oid, "created_at": placed.isoformat(), "updated_at": placed.isoformat(),
        "total_price": f"{gross:.2f}", "currency": ccy,
        "tags": ",".join(tags), "test": False,
        "cancelled_at": placed.isoformat() if cancelled else None,
        "line_items": [{"quantity": 1}] * units, "refunds": [],
    }
    if send("orders/create", "/webhooks/orders/create", order, str(uuid.uuid4())) == 200:
        n_created += 1
    time.sleep(0.2)

    if not cancelled and random.random() < 0.3:
        upd = dict(order)
        upd["updated_at"] = (placed + timedelta(hours=2)).isoformat()
        if random.random() < 0.4:
            amt = round(gross * random.uniform(0.03, 0.15), 2)
            upd["refunds"] = [{"id": 870000 + oid,
                "admin_graphql_api_id": f"gid://shopify/Refund/{870000+oid}",
                "transactions": [{"kind":"refund","status":"success","amount":f"{amt:.2f}"}]}]
        else:
            upd["line_items"] = upd["line_items"] + [{"quantity": 1}]
        if send("orders/updated", "/webhooks/orders/update", upd, str(uuid.uuid4())) == 200:
            n_upd += 1
        time.sleep(0.2)

    if not cancelled and random.random() < 0.12:
        rp = {"order_id": oid, "refund": {"id": 860000 + oid,
            "admin_graphql_api_id": f"gid://shopify/Refund/{860000+oid}",
            "transactions": [{"kind":"refund","status":"success","amount":f"{round(gross*random.uniform(0.03,0.12),2):.2f}"}]}}
        if send("refunds/create", "/webhooks/refunds/create", rp, str(uuid.uuid4())) == 200:
            n_ref += 1
        time.sleep(0.2)

print(f"store2 seeded: {n_created} created | {n_upd} updated | {n_ref} refunds")
