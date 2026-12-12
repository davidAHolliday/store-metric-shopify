#!/usr/bin/env python3
"""
M3 verification: merchant partition isolation + CSV export gating.

Injects SIM data (neighbour merchant's store + facts for both), then asserts
through the RUNNING SERVER (:6833) that:
  1. /app loader data contains ONLY the logged-in merchant's stores/facts.
  2. Free plan  -> /app/export/* redirects to the designed upsell (not 403).
  3. Pro plan   -> export returns CSV shaped exactly like the vitest contract.
Afterwards ALL sim data + subscription row is PURGED (clean state restored).
"""
import io
import json
import sqlite3
import sys
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "prisma" / "dev.sqlite"
BASE = "http://localhost:6833"
UA = "Mozilla/5.0 (X11; Linux x86_64) Chrome/126 Safari/537.36"
SHOP = "research-engine.myshopify.com"
NEIGHBOUR = "sim-neighbour-store.myshopify.com"
NEIGHBOUR_ORG = "uid:999999"

failures = []


def check(step, cond, detail=""):
    print(f"[{'PASS' if cond else 'FAIL'}] {step}{(' :: ' + detail) if detail else ''}")
    if not cond:
        failures.append(step)


def db_exec(sql, args=()):
    con = sqlite3.connect(DB)
    try:
        cur = con.execute(sql, args)
        con.commit()
        return cur.fetchall()
    finally:
        con.close()


def seed():
    db_exec("INSERT OR IGNORE INTO Store (shop, merchantOrgId, displayName) VALUES (?,?,?)",
            (NEIGHBOUR, NEIGHBOUR_ORG, "(sim neighbour)"))
    nid = db_exec("SELECT id FROM Store WHERE shop=?", (NEIGHBOUR,))[0][0]
    oid = db_exec("SELECT id FROM Store WHERE shop=?", (SHOP,))[0][0]
    db_exec(
        """INSERT INTO OrderFact (storeId, shopifyOrderId, orderNumber, placedAt, lastUpdatedAt,
             grossRevenue, refundedAmount, units, currency, tags, cancelled)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        (nid, "NEIGH-ORDER-1", 1001, "2026-12-10T12:00:00.000Z", None, 555.55, 0, 2, "USD", "[]", 0))
    db_exec(
        """INSERT INTO OrderFact (storeId, shopifyOrderId, orderNumber, placedAt, lastUpdatedAt,
             grossRevenue, refundedAmount, units, currency, tags, cancelled)
           VALUES (?,?,?,?,?,?,?,?,?,?,?)""",
        (oid, "SIM-OWN-1", 2002, "2026-12-10T13:00:00.000Z", None, 88.1, 0, 1, "USD", "[\"vip\"]", 0))
    return nid, oid


def fetch(path):
    req = urllib.request.Request(BASE + path, headers={"User-Agent": UA})
    class NoRedirect(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None
    op = urllib.request.build_opener(NoRedirect)
    try:
        with op.open(req, timeout=60) as r:
            return r.status, {k.lower(): v for k, v in r.headers.items()}, r.read().decode(errors="replace")
    except urllib.error.HTTPError as e:
        return e.code, {k.lower(): v for k, v in e.headers.items()}, e.read().decode(errors="replace")


def main():
    nid, oid = seed()
    try:
        # ---- 1) partition isolation via the live dashboard loader ------------
        st, _, body = fetch(f"/app?shop={SHOP}&_data=routes%2Fapp._index")
        data = json.loads(body) if st == 200 else {}
        shops_in_payload = [sv["shop"] for sv in data.get("storeViews", [])]
        check("dashboard 200", st == 200, f"http={st}")
        check("logged-in merchant sees ONLY own partition stores",
              shops_in_payload == [SHOP], json.dumps(shops_in_payload))
        check("neighbour merchant store hidden", NEIGHBOUR not in body)
        check("neighbour order facts absent from aggregate",
              "555.55" not in json.dumps(data.get("consolidated")), json.dumps(data.get("consolidated")))
        own_total = sum(sv["summary"]["gross_revenue"] for sv in data.get("storeViews", []))
        check("own facts visible (incl. injected sim order; no over-purging)", own_total >= 88.09,
              f"gross={own_total}")

        # ---- 2) stores route partition view ---------------------------------
        st, _, body = fetch(f"/app/stores?shop={SHOP}&_data=routes%2Fapp.stores")
        lstores = json.loads(body)["stores"] if st == 200 else []
        check("stores route scoped to partition", [s["shop"] for s in lstores] == [SHOP],
              json.dumps([s["shop"] for s in lstores]))

        # ---- 3) CSV gate on FREE --------------------------------------------
        db_exec("DELETE FROM Subscription")
        st, hdr, _ = fetch(f"/app/export/orders?shop={SHOP}")
        loc = hdr.get("Location") or hdr.get("location") or ""
        check("Free plan: export redirects to designed upsell", st == 302 and "/app/billing" in loc,
              f"{st} -> {loc}")

        # ---- 4) CSV under PRO (local gate row = what the webhook maintains) --
        db_exec(
            "INSERT INTO Subscription (shop, plan, status, appSubscriptionId, updatedAt) VALUES (?,?,?,?,CURRENT_TIMESTAMP)",
            (SHOP, "PRO", "ACTIVE", "gid://shopify/AppSubscription/SIM"))
        st, hdr, body = fetch(f"/app/export/orders?shop={SHOP}")
        check("Pro plan: orders CSV 200 + text/csv", st == 200 and "text/csv" in (hdr.get("content-type") or ""),
              f"{st} {hdr.get('content-type')}")
        check("CSV disposition header", "attachment" in (hdr.get("content-disposition") or ""), hdr.get("content-disposition", ""))
        lines = [l for l in body.split("\r\n") if l]
        check("orders CSV header exact", lines and lines[0] ==
              "store_shop,shopify_order_id,placed_at_utc,updated_at_utc,currency,units,gross_revenue,refunded_amount,net_revenue,tags,cancelled",
              lines[0] if lines else "<empty>")
        data_rows = lines[1:]
        check("CSV partition-scoped (every row is this merchant's own store, never the neighbour)",
              bool(data_rows) and all(l.startswith(SHOP + ",") for l in data_rows) and NEIGHBOUR not in body,
              f"{len(data_rows)} data rows")

        st, _, body = fetch(f"/app/export/aggregates?shop={SHOP}")
        check("aggregates CSV 200", st == 200)
        agg = [l for l in body.split("\r\n") if l]
        check("aggregates CSV header exact", agg and agg[0] == "store_shop,day_utc,orders,units,net_revenue",
              agg[0] if agg else "<empty>")
    finally:
        # ---- cleanup: purge ALL sim data + subscription (clean state) --------
        db_exec("DELETE FROM OrderFact")
        db_exec("DELETE FROM RefundFact")
        db_exec("DELETE FROM AggregateHour")
        db_exec("DELETE FROM Subscription")
        db_exec("DELETE FROM Store WHERE shop=?", (NEIGHBOUR,))
        remaining = db_exec("SELECT shop, merchantOrgId FROM Store")
        print("cleanup: remaining Store rows:", remaining)

    print()
    if failures:
        print(f"RESULT: {len(failures)} FAILED -> {failures}")
        sys.exit(1)
    print("RESULT: ALL CHECKS PASSED (sim data purged afterwards)")


if __name__ == "__main__":
    main()
