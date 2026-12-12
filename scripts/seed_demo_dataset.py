#!/usr/bin/env python3
"""Seed a rich demo dataset: ~60 orders across 60 days, varied tags/currencies/refunds.

Uses the signed-webhook simulator path (HMAC-authentic, exercises real ingestion).
Order ids in a dedicated range 910000000+ so they're identifiable & purgeable.
"""
import base64, hashlib, hmac, json, os, random, ssl, sys, time, urllib.request, uuid
from datetime import datetime, timedelta, timezone

BASE = "https://" + open("/tmp/mm_tunnel_host").read().strip()
ENV = {}
for line in open(os.path.expanduser("~/projects/multistore-metrics/.env")):
    line = line.strip()
    if line and "=" in line and not line.startswith("#"):
        k, _, v = line.partition("=")
        ENV[k] = v
SECRET = ENV["SHOPIFY_MM_SECRET"].encode()
SHOP = "research-engine.myshopify.com"
CTX = ssl.create_default_context()
random.seed(20261212)

TAG_POOL = ["vip", "wholesale", "sample", "test", "affiliate", "retail", "promo-dec"]
CCYS = [("USD", 1.0), ("EUR", 1.0), ("GBP", 1.0)]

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
created = updated = refunded = 0
N = 60
for i in range(N):
    oid = 910000000 + i
    days_ago = random.randint(0, 59)
    placed = today - timedelta(days=days_ago, hours=random.randint(0, 23))
    ccy, _ = random.choice(CCYS)
    n_items = random.randint(1, 4)
    units = sum(random.randint(1, 3) for _ in range(n_items))
    price = round(random.uniform(12, 240), 2)
    gross = round(price * units * random.uniform(0.9, 1.4), 2)
    tags = random.sample(TAG_POOL, k=random.randint(0, 3))
    cancelled = random.random() < 0.07

    order = {
        "id": oid,
        "created_at": placed.isoformat(),
        "updated_at": placed.isoformat(),
        "total_price": f"{gross:.2f}",
        "currency": ccy,
        "tags": ",".join(tags),
        "test": False,
        "cancelled_at": placed.isoformat() if cancelled else None,
        "line_items": [{"quantity": 1}] * units,
        "refunds": [],
    }
    wid = str(uuid.uuid4())
    if send("orders/create", "/webhooks/orders/create", order, wid) == 200:
        created += 1
    time.sleep(0.25)

    # ~35% get an updated state (extra unit or small refund) — exercises orders/updated path
    if not cancelled and random.random() < 0.35:
        upd = dict(order)
        upd["updated_at"] = (placed + timedelta(hours=3)).isoformat()
        refund_amt = 0
        if random.random() < 0.5:
            refund_amt = round(gross * random.uniform(0.05, 0.3), 2)
            upd["refunds"] = [{
                "id": 880000 + oid,
                "admin_graphql_api_id": f"gid://shopify/Refund/{880000 + oid}",
                "transactions": [{"kind": "refund", "status": "success", "amount": f"{refund_amt:.2f}"}],
            }]
        else:
            upd["line_items"] = upd["line_items"] + [{"quantity": 1}]
        if send("orders/updated", "/webhooks/orders/update", upd, str(uuid.uuid4())) == 200:
            updated += 1
        time.sleep(0.25)

    # ~15% get an incremental standalone refund
    if not cancelled and random.random() < 0.15:
        rid = 890000 + oid
        amt = round(gross * random.uniform(0.04, 0.18), 2)
        rp = {"order_id": oid, "refund": {
            "id": rid, "admin_graphql_api_id": f"gid://shopify/Refund/{rid}",
            "transactions": [{"kind": "refund", "status": "success", "amount": f"{amt:.2f}"}],
        }}
        if send("refunds/create", "/webhooks/refunds/create", rp, str(uuid.uuid4())) == 200:
            refunded += 1
        time.sleep(0.25)

print(f"seeded: {created} created | {updated} updated-states | {refunded} standalone refunds")
