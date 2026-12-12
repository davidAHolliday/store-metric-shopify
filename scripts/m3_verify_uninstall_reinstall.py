#!/usr/bin/env python3
"""
JUBILEE TRAP — live uninstall/reinstall simulation (local server only, zero
Shopify mutations beyond the offline-token origin we restore).

Sequence:
  0. Seed sim facts + a subscription row for the dev shop (dirty state proof).
  1. Snapshot the Session table (so the dev env keeps its OAuth token).
  2. Fire a real HMAC-signed app/uninstalled webhook at :6833.
  3. Assert TOTAL purge: OrderFact/RefundFact/AggregateHour/Store/ViewSetting/
     Subscription + Session rows — clean slate for reinstall.
  4. Restore the session (stands in for a fresh reinstall OAuth grant) and hit
     /app — the dashboard must bootstrap the store row + backfill from scratch.
  5. Assert the store row was recreated and the shop dashboard renders 200.
"""
import base64
import hashlib
import hmac
import json
import sqlite3
import sys
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "prisma" / "dev.sqlite"
BASE = "http://localhost:6833"
SHOP = "research-engine.myshopify.com"

failures = []


def check(step, cond, detail=""):
    print(f"[{'PASS' if cond else 'FAIL'}] {step}{(' :: ' + detail) if detail else ''}")
    if not cond:
        failures.append(step)


def db_exec(sql, args=(), fetch=False):
    con = sqlite3.connect(DB)
    try:
        cur = con.execute(sql, args)
        rows = cur.fetchall() if fetch else None
        con.commit()
        return rows
    finally:
        con.close()


def env_secret():
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith("SHOPIFY_MM_SECRET="):
            return line.split("=", 1)[1].strip()
    return None


def send_webhook(topic, payload_obj, shop_domain):
    body = json.dumps(payload_obj).encode()
    sig = base64.b64encode(hmac.new(env_secret().encode(), body, hashlib.sha256).digest()).decode()
    req = urllib.request.Request(
        f"{BASE}/webhooks/app/uninstalled",
        data=body,
        headers={
            "Content-Type": "application/json",
            "X-Shopify-Hmac-Sha256": sig,
            "X-Shopify-Shop-Domain": shop_domain,
            "X-Shopify-Topic": topic,
            "X-Shopify-API-Version": "2026-10",
            "X-Shopify-Webhook-Id": str(uuid.uuid4()),
        },
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return r.status


def counts():
    con = sqlite3.connect(DB)
    out = {}
    for t in ["OrderFact", "RefundFact", "AggregateHour", "Store", "ViewSetting",
              "Subscription", "Session", "WebhookReceipt"]:
        out[t] = con.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
    con.close()
    return out


def main():
    before = counts()
    print("before:", json.dumps(before))

    # 0) dirty state
    sid = db_exec("SELECT id FROM Store WHERE shop=?", (SHOP,), fetch=True)[0][0]
    db_exec(
        "INSERT INTO OrderFact (storeId, shopifyOrderId, placedAt, grossRevenue, units, currency, tags, cancelled)"
        " VALUES (?,?,?,?,?,?,?,?)",
        (sid, "JUBILEE-1", "2026-12-11T10:00:00.000Z", 10.0, 1, "USD", "[]", 0),
    )
    db_exec(
        "INSERT INTO Subscription (shop, plan, status, appSubscriptionId, updatedAt)"
        " VALUES (?,?,?,?,CURRENT_TIMESTAMP)",
        (SHOP, "PRO", "ACTIVE", "gid://shopify/AppSubscription/JUBILEE"),
    )

    # 1) snapshot session rows
    con = sqlite3.connect(DB)
    con.row_factory = sqlite3.Row
    session_rows = [dict(r) for r in con.execute("SELECT * FROM Session").fetchall()]
    con.close()
    check("snapshot sessions for restore", len(session_rows) > 0)

    # 2) fire uninstall webhook
    st = send_webhook("app/uninstalled", {"shop_domain": SHOP, "id": 1}, SHOP)
    check("uninstall webhook accepted", st == 200, f"http={st}")

    # 3) total purge
    after = counts()
    print("after :", json.dumps(after))
    check("metric facts purged", after["OrderFact"] == 0 and after["RefundFact"] == 0 and after["AggregateHour"] == 0,
          json.dumps(after))
    check("store row purged", after["Store"] == 0)
    check("view settings purged", after["ViewSetting"] == 0)
    check("subscription REMEMBERED nowhere (no charge after uninstall)", after["Subscription"] == 0)
    check("session cleaned", after["Session"] == 0)

    # 4) reinstall equivalent: restore session, hit dashboard
    con = sqlite3.connect(DB)
    cols = session_rows[0].keys()
    ph = ",".join(["?"] * len(cols))
    for row in session_rows:
        con.execute(f"INSERT OR REPLACE INTO Session ({','.join(cols)}) VALUES ({ph})", [row[c] for c in cols])
    con.commit()
    con.close()

    req = urllib.request.Request(
        f"{BASE}/app?shop={SHOP}", headers={"User-Agent": "Mozilla/5.0 Chrome/126"})
    with urllib.request.urlopen(req, timeout=60) as r:
        check("post-reinstall dashboard renders", r.status == 200, f"http={r.status}")
        page = r.read().decode(errors="replace")

    recovered = counts()
    check("dashboard bootstrap recreated the store row", recovered["Store"] >= 1,
          json.dumps(recovered))
    check("subscription row NOT resurrected (merchant starts on Free after reinstall)",
          recovered["Subscription"] == 0)

    print()
    if failures:
        print(f"RESULT: {len(failures)} FAILED -> {failures}")
        sys.exit(1)
    print("RESULT: JUBILEE TRAP VERIFIED — uninstall wipes everything, reinstall starts clean")


if __name__ == "__main__":
    main()
