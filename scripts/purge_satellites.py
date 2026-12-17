"""Purge satellite stores (11 test-basic, 12 putaway) after uninstall — manual jubilee."""
import sqlite3

c = sqlite3.connect("/home/hermes/projects/multistore-metrics/prisma/dev.sqlite")
for sid, shop in [(11, "test-store-basic-ajkorlqy.myshopify.com"),
                  (12, "putaway-api-preview-test.myshopify.com")]:
    c.execute("DELETE FROM OrderFact WHERE storeId=?", (sid,))
    c.execute("DELETE FROM RefundFact WHERE storeId=?", (sid,))
    c.execute("DELETE FROM AggregateHour WHERE storeId=?", (sid,))
    c.execute("DELETE FROM WidgetSetting WHERE storeId=?", (sid,))
    c.execute("DELETE FROM Subscription WHERE shop=?", (shop,))
    c.execute("DELETE FROM Session WHERE shop=?", (shop,))
    c.execute("DELETE FROM ViewSetting WHERE shop=?", (shop,))
    c.execute("DELETE FROM Store WHERE id=?", (sid,))
    print("purged", shop)
c.commit()
print("--- after ---")
print("stores:", c.execute("SELECT id, shop FROM Store").fetchall())
print("facts:", c.execute("SELECT storeId, COUNT(*) FROM OrderFact GROUP BY storeId").fetchall())
print("subs:", c.execute("SELECT shop, plan, status FROM Subscription").fetchall())
