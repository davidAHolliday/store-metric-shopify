#!/usr/bin/env python3
"""Simulate signed Shopify webhooks against the live tunnel (M2 verification)."""
import base64, hashlib, hmac, json, os, ssl, sys, urllib.request, uuid, time

BASE = "https://" + open(os.environ.get("MM_TUNNEL_FILE", "/tmp/mm_tunnel_host")).read().strip()
ENV = {}
for line in open(os.path.expanduser("~/projects/multistore-metrics/.env")):
    line = line.strip()
    if line and "=" in line and not line.startswith("#"):
        k, _, v = line.partition("=")
        ENV[k] = v

SECRET = ENV["SHOPIFY_MM_SECRET"].encode()
SHOP = "research-engine.myshopify.com"
ctx = ssl.create_default_context()

def send(topic, path, payload, webhook_id=None, bad_hmac=False):
    body = json.dumps(payload).encode()
    digest = hmac.new(SECRET, body, hashlib.sha256).digest()
    b64 = base64.b64encode(digest).decode()
    req = urllib.request.Request(BASE + path, data=body, method="POST")
    req.add_header("Content-Type", "application/json")
    req.add_header("X-Shopify-Topic", topic)
    req.add_header("X-Shopify-Shop-Domain", SHOP)
    req.add_header("X-Shopify-Api-Version", "2026-10")
    req.add_header("X-Shopify-Webhook-Id", webhook_id or str(uuid.uuid4()))
    req.add_header("X-Shopify-Hmac-Sha256", "BOGUS" if bad_hmac else b64)
    req.add_header("User-Agent", "Shopify-Webhooks/1.0")
    try:
        with urllib.request.urlopen(req, context=ctx, timeout=30) as resp:
            return resp.status, resp.read().decode()[:200]
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode()[:200]

ORDER = {
    "id": 900111222,
    "created_at": "2026-12-12T09:30:00Z",
    "updated_at": "2026-12-12T09:30:05Z",
    "total_price": "150.00",
    "currency": "USD",
    "tags": "vip,integration-sim",
    "test": False,
    "cancelled_at": None,
    "line_items": [{"quantity": 2}, {"quantity": 1}],
    "refunds": [],
}

wid = str(uuid.uuid4())
s1 = send("orders/create", "/webhooks/orders/create", ORDER, webhook_id=wid)
print("orders/create:", s1)
print("replay same webhook id:", send("orders/create", "/webhooks/orders/create", ORDER, webhook_id=wid))
print("bad-hmac rejected:", send("orders/create", "/webhooks/orders/create", ORDER, bad_hmac=True))

# orders/update WITH an embedded refund (revised state — edited down, partially refunded)
UPDATED = dict(ORDER)
UPDATED["updated_at"] = "2026-12-12T10:00:00Z"
UPDATED["line_items"] = [{"quantity": 2}]
UPDATED["refunds"] = [{
    "id": 771001,
    "admin_graphql_api_id": "gid://shopify/Refund/771001",
    "transactions": [{"kind": "refund", "status": "success", "amount": "25.00"}],
}]
time.sleep(1)
print("orders/update (with refund):", send("orders/update", "/webhooks/orders/update", UPDATED))

# refunds/create for a SECOND refund (incremental, unseen order state elsewhere unchanged)
REFUND_PAYLOAD = {
    "order_id": 900111222,
    "refund": {
        "id": 771002,
        "admin_graphql_api_id": "gid://shopify/Refund/771002",
        "transactions": [{"kind": "refund", "status": "success", "amount": "10.00"}],
    },
}
time.sleep(1)
print("refunds/create:", send("refunds/create", "/webhooks/refunds/create", REFUND_PAYLOAD))
print("refunds/create replay:", send("refunds/create", "/webhooks/refunds/create", REFUND_PAYLOAD))
