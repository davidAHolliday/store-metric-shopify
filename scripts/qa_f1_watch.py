"""QA F1 watcher: poll OrderFact + WebhookReceipt for NEW rows from test-basic store (id 11).
Runs up to 5 minutes; reports the moment the order lands."""
import sqlite3, time, json

DB = "/home/hermes/projects/multistore-metrics/prisma/dev.sqlite"

def snap():
    c = sqlite3.connect(DB)
    facts = c.execute("SELECT storeId, COUNT(*) FROM OrderFact GROUP BY storeId").fetchall()
    receipts = c.execute("SELECT COUNT(*) FROM WebhookReceipt").fetchone()[0]
    latest = c.execute("""SELECT f.storeId, f.shopifyOrderId, f.placedAt, f.grossRevenue
                          FROM OrderFact f ORDER BY f.id DESC LIMIT 3""").fetchall()
    return dict(facts), receipts, latest

if __name__ == "__main__":
    base_facts, base_receipts, _ = snap()
    print(f"baseline: facts={base_facts} receipts={base_receipts}")
    print("watching for 300s — create the order in Shopify admin now...\n")
    deadline = time.time() + 300
    while time.time() < deadline:
        time.sleep(15)
        f, r, latest = snap()
        if f != base_facts or r > base_receipts:
            print(f"CHANGE DETECTED at {time.strftime('%H:%M:%S')}:")
            print("  facts:", f)
            print("  receipts:", r, f"(+{r - base_receipts})")
            for row in latest:
                print("  latest fact:", row)
            break
        print(f"  ...{time.strftime('%H:%M:%S')} no change yet (facts={f.get(11, 0)} on store 11)")
    else:
        print("TIMEOUT: no webhook/ingest in 5 min. Check webhook registration for store 11.")
