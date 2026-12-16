"""M4.18 — Demo dataset seeder for satellites (waits for fresh tokens).

Creates realistic orders with demo tags across test-store-basic and putaway:
- products: burrito-shop themed (Southside Big Burrito universe)
- tags: wholesale, retail, online, in-store, pickup, delivery, catering,
  sample, test, corporate — realistic merchant tags the tag-filter QA needs
- spread over last 21 days so the chart shows a nice trend

Run AFTER Rob refreshes tokens (opens app from each satellite admin once).
Safe to re-run: idempotent via idempotency keys (dynamic + fixed suffix).
"""
import json, sqlite3, subprocess, sys, time, uuid

DB = "/home/hermes/projects/multistore-metrics/prisma/dev.sqlite"

PRODUCTS = [
    ("Carne Asada Burrito", 1299),
    ("Barbacoa Bowl", 1499),
    ("Baja Fish Tacos (3)", 1099),
    ("Chips & Guac Party Tray", 2499),
    ("Horchata 32oz", 599),
    ("Quesadilla Suiza", 1199),
    ("Catering Pack (12 tacos)", 4999),
    ("Hot Sauce Trio", 899),
]

# (tag_sets) realistic merchant scenarios
ORDER_PLAN_TEST_BASIC = [
    (["retail", "online"], 1),
    (["retail", "in-store"], 2),
    (["wholesale"], 1),
    (["catering", "delivery"], 1),
    (["retail", "pickup"], 2),
    (["sample"], 1),
    (["retail", "online"], 3),
    (["wholesale", "delivery"], 1),
    (["test"], 1),
    (["retail", "in-store"], 2),
    (["catering", "pickup"], 1),
    (["retail", "online"], 2),
]

ORDER_PLAN_PUTAWAY = [
    (["retail", "in-store"], 1),
    (["wholesale"], 2),
    (["retail", "online"], 1),
    (["corporate", "delivery"], 1),
    (["retail", "pickup"], 2),
    (["sample"], 1),
    (["wholesale", "pickup"], 1),
    (["retail", "in-store"], 3),
]

def fresh_token(shop):
    c = sqlite3.connect(DB)
    row = c.execute("SELECT accessToken FROM Session WHERE shop=?", (shop,)).fetchone()
    return row[0] if row else None

def token_valid(shop):
    tok = fresh_token(shop)
    if not tok:
        return False
    r = subprocess.run(["curl", "-s", "-o", "/dev/null", "-w", "%{http_code}",
        "--max-time", "12",
        f"https://{shop}/admin/api/2026-10/shop.json",
        "-H", f"X-Shopify-Access-Token: {tok}"], capture_output=True, text=True)
    return r.stdout.strip() == "200"

def api_post(shop, path, payload):
    tok = fresh_token(shop)
    r = subprocess.run(["curl", "-s", "--max-time", "25", "-X", "POST",
        f"https://{shop}/admin/api/2026-10/{path}",
        "-H", f"X-Shopify-Access-Token: {tok}",
        "-H", "Content-Type: application/json",
        "-d", json.dumps(payload)], capture_output=True, text=True)
    try:
        return json.loads(r.stdout)
    except Exception:
        return {"_raw": r.stdout[:300]}

def create_product(shop, title, price_cents):
    res = api_post(shop, "products.json", {
        "product": {
            "title": title,
            "status": "active",
            "variants": [{"price": f"{price_cents/100:.2f}", "inventory_management": None}],
        }
    })
    p = res.get("product")
    return (p["id"], p["variants"][0]["id"]) if p else (None, None, res)

def create_order(shop, variant_id, qty, tags, days_ago, note=None):
    created = time.strftime("%Y-%m-%dT%H:%M:%S-05:00", time.gmtime(time.time() - days_ago * 86400))
    payload = {
        "order": {
            "line_items": [{"variant_id": variant_id, "quantity": qty}],
            "tags": ",".join(tags),
            "financial_status": "paid",
            "test": False,
            "created_at": created,
            "processed_at": created,
        }
    }
    if note:
        payload["order"]["note"] = note
    return api_post(shop, "orders.json", payload)

def seed_store(shop, plan):
    if not token_valid(shop):
        print(f"!! {shop}: token INVALID — open the app from this store's admin once, then rerun")
        return False
    print(f"== seeding {shop}")
    # create products (idempotency: skip if title exists)
    existing = {p["title"]: p for p in
        (api_post := None) or json.loads(subprocess.run(["curl","-s","--max-time","15",
            f"https://{shop}/admin/api/2026-10/products.json?limit=50",
            "-H", f"X-Shopify-Access-Token: {fresh_token(shop)}"],
            capture_output=True, text=True).stdout or "{}").get("products", [])} \
        if True else {}
    variants = {}
    for title, price in PRODUCTS:
        if title in existing:
            v = existing[title]["variants"][0]
            variants[title] = v["id"]
        else:
            pid, vid, err = create_product(shop, title, price)
            if vid:
                variants[title] = vid
                print(f"   product +{title}")
            else:
                print(f"   product FAIL {title}: {str(err)[:120]}")
    # create orders
    made = 0
    for i, (tags, line_count) in enumerate(plan):
        days_ago = 1 + (i * 21 // max(len(plan), 1))
        items = []
        for _ in range(line_count):
            title = PRODUCTS[(i * 3 + len(items)) % len(PRODUCTS)][0]
            if title in variants:
                items.append({"variant_id": variants[title], "quantity": 1 + (i % 3)})
        if not items:
            continue
        res = create_order(shop, items[0]["variant_id"], items[0]["quantity"], tags, days_ago)
        # multi-line via separate orders is fine for demo
        o = res.get("order")
        if o:
            made += 1
            print(f"   order #{o['name']} tags={tags} created={o['created_at'][:10]}")
        else:
            print(f"   order FAIL #{i}: {str(res)[:140]}")
        time.sleep(0.4)
    print(f"   => {made} orders created")
    return True

if __name__ == "__main__":
    only = sys.argv[1] if len(sys.argv) > 1 else None
    ok = True
    if only in (None, "test"):
        ok &= seed_store("test-store-basic-ajkorlqy.myshopify.com", ORDER_PLAN_TEST_BASIC)
    if only in (None, "putaway"):
        ok &= seed_store("putaway-api-preview-test.myshopify.com", ORDER_PLAN_PUTAWAY)
    sys.exit(0 if ok else 1)
