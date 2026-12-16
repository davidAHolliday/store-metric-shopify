"""M4.18: seed REAL Shopify orders (source-of-truth demo data).

Creates actual orders in satellite stores via Admin API so Shopify itself
holds the demo data; our app ingests via webhooks like any real order.
Dev-store rate limit: 5 orders/minute (paced).

Token paths:
  A) Custom-app tokens (recommended now): Rob creates a custom app in each
     satellite store admin w/ write_orders + write_products scopes, pastes
     the token into demo_tokens.json. Cleanly separate from our app's
     read-only scopes.
  B) App tokens (later): add write_orders to app scopes + re-auth, then this
     script can reuse the app's offline session tokens.
"""
import json
import os
import subprocess
import sys
import time

BASE = "/home/hermes/projects/multistore-metrics"
DB = f"{BASE}/prisma/dev.sqlite"
TOKENS_FILE = f"{BASE}/scripts/demo_tokens.json"

PRODUCTS = [
    ("Carne Asada Burrito", "1299"),
    ("Barbacoa Bowl", "1499"),
    ("Baja Fish Tacos (3)", "1099"),
    ("Chips & Guac Party Tray", "2499"),
    ("Horchata 32oz", "599"),
    ("Quesadilla Suiza", "1199"),
    ("Catering Pack (12 tacos)", "4999"),
    ("Hot Sauce Trio", "899"),
]

ORDER_PLANS = {
    "research-engine.myshopify.com": [
        (["retail", "online"], 2, 1),
        (["wholesale"], 10, 2),
        (["retail", "in-store"], 3, 3),
        (["catering", "delivery"], 6, 4),
        (["retail", "pickup"], 2, 6),
        (["corporate"], 12, 8),
        (["wholesale", "delivery"], 8, 10),
        (["retail", "online"], 4, 12),
        (["catering", "corporate"], 18, 14),
        (["retail", "in-store"], 5, 15),
        (["wholesale", "pickup"], 9, 16),
        (["sample"], 1, 17),
        (["retail", "online"], 3, 18),
        (["catering", "pickup"], 15, 19),
        (["wholesale"], 11, 20),
    ],
    "test-store-basic-ajkorlqy.myshopify.com": [
        (["retail", "online"], 2, 1),
        (["retail", "in-store"], 1, 2),
        (["wholesale"], 3, 4),
        (["catering", "delivery"], 1, 6),
        (["retail", "pickup"], 2, 8),
        (["sample"], 1, 10),
        (["retail", "online"], 3, 12),
        (["wholesale", "delivery"], 2, 14),
        (["test"], 1, 16),
        (["retail", "in-store"], 2, 18),
        (["catering", "pickup"], 1, 19),
        (["retail", "online"], 2, 20),
    ],
    "putaway-api-preview-test.myshopify.com": [
        (["wholesale"], 12, 1),
        (["catering", "delivery"], 8, 2),
        (["corporate"], 15, 3),
        (["wholesale", "pickup"], 10, 5),
        (["retail", "in-store"], 2, 7),
        (["catering", "corporate"], 20, 9),
        (["wholesale"], 14, 11),
        (["retail", "online"], 3, 13),
        (["corporate", "delivery"], 18, 15),
        (["wholesale", "delivery"], 9, 17),
        (["catering", "pickup"], 25, 19),
        (["retail", "in-store"], 4, 20),
    ],
}


def load_tokens():
    if not os.path.exists(TOKENS_FILE):
        print(f"Create {TOKENS_FILE} like:")
        print(json.dumps({
            "test-store-basic-ajkorlqy.myshopify.com": "shpat_...",
            "putaway-api-preview-test.myshopify.com": "shpat_...",
        }, indent=2))
        sys.exit(1)
    return json.load(open(TOKENS_FILE))


def api(shop, token, method, path, payload=None):
    cmd = ["curl", "-s", "--max-time", "25", "-X", method,
           f"https://{shop}/admin/api/2026-10/{path}",
           "-H", f"X-Shopify-Access-Token: {token}",
           "-H", "Content-Type: application/json"]
    if payload is not None:
        cmd += ["-d", json.dumps(payload)]
    r = subprocess.run(cmd, capture_output=True, text=True)
    try:
        return json.loads(r.stdout)
    except Exception:
        return {"_raw": r.stdout[:300]}


def ensure_products(shop, token):
    have = {p["title"]: p for p in api(shop, token, "GET", "products.json?limit=50").get("products", [])}
    ids = {}
    for title, price in PRODUCTS:
        if title in have:
            ids[title] = have[title]["variants"][0]["admin_graphql_api_id"] or have[title]["variants"][0]["id"]
            continue
        res = api(shop, token, "POST", "products.json", {
            "product": {"title": title, "status": "active",
                        "variants": [{"price": f"{int(price)/100:.2f}"}]}})
        p = res.get("product")
        if p:
            ids[title] = p["variants"][0]["id"]
            print(f"   product + {title}")
        else:
            print(f"   product FAIL {title}: {str(res)[:140]}")
        time.sleep(0.5)
    return ids


def make_order(shop, token, variant_ids, tags, days_ago):
    created = time.strftime("%Y-%m-%dT%H:%M:%S-06:00", time.gmtime(time.time() - days_ago * 86400))
    items = []
    titles = list(variant_ids)
    # quantity scales with plan line (bigger for wholesale/catering/corporate)
    big = any(t in ("wholesale", "catering", "corporate") for t in tags)
    base_qty = 3 if big else 1
    for k in range(max(1, len(tags) // 2 + 1)):
        title = titles[(days_ago + k) % len(titles)]
        items.append({"variant_id": variant_ids[title], "quantity": base_qty + k})
    return api(shop, token, "POST", "orders.json", {
        "order": {
            "line_items": items,
            "tags": ",".join(tags),
            "financial_status": "paid",
            "created_at": created,
            "processed_at": created,
            "inventory_behaviour": "bypass",
            "note": f"Demo order ({'+'.join(tags)})",
        }})


def seed(shop, token, plan):
    print(f"== {shop}")
    if not api(shop, token, "GET", "shop.json").get("shop"):
        print("   token INVALID - check demo_tokens.json")
        return 0
    vids = ensure_products(shop, token)
    if not vids:
        return 0
    made = 0
    for tags, _linecount, days_ago in plan:
        res = make_order(shop, token, vids, tags, days_ago)
        o = res.get("order")
        if o:
            made += 1
            print(f"   order {o['name']} tags={'+'.join(tags)} day=-{days_ago}")
        else:
            print(f"   order FAIL {tags}: {str(res)[:160]}")
        time.sleep(13)  # dev stores: max 5 orders/min
    print(f"   => {made}/{len(plan)} orders")
    return made


if __name__ == "__main__":
    tokens = load_tokens()
    only = sys.argv[1] if len(sys.argv) > 1 else None
    total = 0
    for shop, plan in ORDER_PLANS.items():
        if only and only not in shop:
            continue
        tok = tokens.get(shop)
        if not tok:
            print(f"no token for {shop} in demo_tokens.json")
            continue
        total += seed(shop, tok, plan)
    print(f"TOTAL orders created: {total}")
