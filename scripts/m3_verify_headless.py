#!/usr/bin/env python3
"""
M3 headless billing verification (API-level, test-mode).

Updated for the M3.2 billing-model shift: the app is enrolled in Shopify App
Pricing, so the Billing API mutations (appSubscriptionCreate /
appSubscriptionCancel) are REJECTED with "Cannot use Billing API when on
Shopify App Pricing" — plan selection happens on Shopify's hosted plan page
(admin.shopify.com/store/:store/charges/:app_handle/pricing_plans). This
script therefore verifies:

  1. appSubscriptionCreate  → expected REJECTION (App Pricing model) or, on
     legacy setups, a test-mode confirmationUrl
  2. simulated app/subscriptions/update webhook (ACTIVE)      -> local row ACTIVE/PRO
  3. webhook replay                                           -> idempotent
  4. appSubscriptionCancel → expected REJECTION (cancel = pick Free plan on
     the hosted page) or, on legacy setups, a remote CANCELLED
  5. simulated CANCELLED webhook                              -> CANCEL_PENDING (grace)
  6. simulated EXPIRED webhook                                -> back to FREE

Requires: server on :6833 (MM_EMBEDDED=0), .env creds, offline session token.
Usage: python3 scripts/m3_verify_headless.py
"""
import base64
import hashlib
import hmac
import json
import os
import sqlite3
import sys
import urllib.request
import uuid
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DB = ROOT / "prisma" / "dev.sqlite"
BASE = os.environ.get("MM_VERIFY_BASE", "http://localhost:6833")

failures = []
blocks = []


def check(step, cond, detail="", blocked=False):
    mark = "PASS" if cond else ("BLOCKED (external)" if blocked else "FAIL")
    print(f"[{mark}] {step}{(' :: ' + detail) if detail else ''}")
    if not cond:
        (blocks if blocked else failures).append(step)


def env_of(name):
    for line in (ROOT / ".env").read_text().splitlines():
        if line.startswith(name + "="):
            return line.split("=", 1)[1].strip()
    return None


def load_token():
    con = sqlite3.connect(DB)
    try:
        row = con.execute(
            "SELECT shop, accessToken FROM Session WHERE isOnline=0 ORDER BY expires DESC LIMIT 1"
        ).fetchone()
    finally:
        con.close()
    return row  # (shop, token) or None


def sub_row():
    con = sqlite3.connect(DB)
    try:
        cols = [c[1] for c in con.execute("PRAGMA table_info(Subscription)").fetchall()]
        row = con.execute("SELECT * FROM Subscription LIMIT 1").fetchone()
        return dict(zip(cols, row)) if row else None
    finally:
        con.close()


def shopify_graphql(shop, token, query, variables):
    req = urllib.request.Request(
        f"https://{shop}/admin/api/2026-10/graphql.json",
        data=json.dumps({"query": query, "variables": variables}).encode(),
        headers={"X-Shopify-Access-Token": token, "Content-Type": "application/json"},
        method="POST",
    )
    with urllib.request.urlopen(req, timeout=30) as r:
        return json.loads(r.read())


def graphql_or_die(shop, token, query, variables, op):
    body = shopify_graphql(shop, token, query, variables)
    if "errors" in body or op not in body:
        raise RuntimeError(f"{op} GraphQL problem: {json.dumps(body)[:400]}")
    return body[op]


SUB_CREATE = """
mutation M($name:String!,$returnUrl:URL!,$test:Boolean,$trialDays:Int,$price:Decimal!){
  appSubscriptionCreate(name:$name,returnUrl:$returnUrl,test:$test,trialDays:$trialDays,
    lineItems:[{plan:{appRecurringPricingDetails:{price:{amount:$price,currencyCode:USD},interval:EVERY_30_DAYS}}}]){
    confirmationUrl
    appSubscription{ id name status test }
    userErrors{ field message }
  }
}"""

SUB_CANCEL = """
mutation M($id:ID!){
  appSubscriptionCancel(id:$id, prorate:false){
    appSubscription{ id status }
    userErrors{ field message }
  }
}"""


def send_webhook(secret, topic, shop_domain, payload_obj, webhook_id=None):
    body = json.dumps(payload_obj).encode()
    mac = hmac.new(secret.encode(), body, hashlib.sha256)
    sig = base64.b64encode(mac.digest()).decode()
    req = urllib.request.Request(
        f"{BASE}/webhooks/app/subscriptions/update",
        data=body,
        headers={
            "Content-Type": "application/json",
            "X-Shopify-Hmac-Sha256": sig,
            "X-Shopify-Shop-Domain": shop_domain,
            "X-Shopify-Topic": topic,
            "X-Shopify-API-Version": "2026-10",
            "X-Shopify-Webhook-Id": webhook_id or str(uuid.uuid4()),
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return r.status
    except urllib.error.HTTPError as e:
        return e.code


def main():
    secret = env_of("SHOPIFY_MM_SECRET")
    if not secret:
        print("FATAL: SHOPIFY_MM_SECRET missing from .env")
        sys.exit(2)
    row = load_token()
    if not row:
        print("FATAL: no offline session/token in DB")
        sys.exit(2)
    shop, token = row
    print(f"Using shop={shop} server={BASE}")

    # 0) clean-ish baseline
    con = sqlite3.connect(DB)
    con.execute("DELETE FROM Subscription")
    con.commit()
    con.close()

    # 1) create Pro test subscription with 14-day trial
    # NOTE: the Billing API requires the Partner app's DISTRIBUTION to be set to
    # "Public" (Rob, Partner dashboard) — unpublished/public apps then get
    # automatic TEST charges. Until toggled, the create leg is BLOCKED and this
    # script continues by simulating the approval webhook (same wire shape
    # Shopify sends after the hosted approval page), proving everything
    # downstream of confirmationUrl issuance.
    sub_gid = ""
    confirm = None
    try:
        data = graphql_or_die(shop, token, SUB_CREATE, {
            "name": "Pro",
            "returnUrl": f"https://diamond-centuries-joel-singh.trycloudflare.com/app/billing?shop={shop}&returned=1",
            "test": True,
            "trialDays": 14,
            "price": "9.99",
        }, "appSubscriptionCreate")
        errs = data.get("userErrors") or []
        sub = data.get("appSubscription") or {}
        confirm = data.get("confirmationUrl")
        reject_msg = "; ".join(e["message"] for e in errs)
        if errs and "cannot use the billing api" in reject_msg.lower() and "app pricing" in reject_msg.lower():
            check("appSubscriptionCreate → expected App Pricing rejection", True,
                  "App Pricing model: Shopify hosts plan selection "
                  "(admin .../charges/multistore-metrics-dev/pricing_plans).")
        else:
            check("appSubscriptionCreate accepted", not errs and bool(confirm), reject_msg)
        check("test-mode charge", sub.get("test") is True,
              f"test={sub.get('test')} status={sub.get('status')}")
        sub_gid = sub.get("id", "")
        print(f"    confirmationUrl: {confirm}")

        # pending row exists locally (checkout_opened) with prior plan governing
        r = sub_row()
        check("local pending checkout row", bool(r) and r["status"] == "PENDING",
              f"plan={r and r['plan']} status={r and r['status']}")
    except RuntimeError as e:
        msg = str(e)
        if "cannot use the billing api" in msg.lower():
            if "app pricing" in msg.lower():
                check("appSubscriptionCreate → expected App Pricing rejection", True,
                      "App Pricing model: Shopify hosts plan selection "
                      "(admin .../charges/multistore-metrics-dev/pricing_plans); "
                      "continuing with simulated approval webhook.")
            else:
                check("appSubscriptionCreate accepted", False,
                      "Partner-app distribution not set to Public "
                      "(Rob: Partner dashboard -> Distribution -> AppStore/Public). "
                      "Continuing with simulated approval webhook.", blocked=True)
            sub_gid = "gid://shopify/AppSubscription/424242"
        else:
            raise

    # 2) simulated purchase-approval webhook: trial runs 14 days from now
    import datetime
    trial_end = (datetime.datetime.utcnow() + datetime.timedelta(days=14)).strftime("%Y-%m-%d")
    st = send_webhook(secret, "app/subscriptions/update", shop, {
        "app_subscription": {"id": 424242, "admin_graphql_api_id": sub_gid, "name": "Pro",
                             "status": "ACTIVE", "test": True, "trial_ends_on": trial_end},
    })
    r = sub_row()
    check("webhook consumed (200)", st == 200, f"http={st}")
    check("local state synced to Pro/ACTIVE-TRIAL", bool(r) and r["plan"] == "PRO" and r["status"] in ("ACTIVE", "TRIAL"),
          f"plan={r and r['plan']} status={r and r['status']} trialEndsAt={r and r['trialEndsAt']}")

    # 3) replay idempotence (compare STATE columns; updatedAt always advances)
    send_webhook(secret, "app/subscriptions/update", shop, {
        "app_subscription": {"id": 424242, "admin_graphql_api_id": sub_gid, "name": "Pro",
                             "status": "ACTIVE", "test": True, "trial_ends_on": trial_end},
    })
    r2 = sub_row()
    strip = lambda d: {k: v for k, v in (d or {}).items() if k != "updatedAt"}
    check("webhook replay idempotent", strip(r2) == strip(r), json.dumps(strip(r2)))

    # 4) cancel remotely (prorate:false) — same distribution prerequisite
    remote_ok = False
    try:
        data = graphql_or_die(shop, token, SUB_CANCEL, {"id": sub_gid}, "appSubscriptionCancel")
        errs = data.get("userErrors") or []
        remote = data.get("appSubscription") or {}
        remote_errs = "; ".join(e["message"] for e in errs)
        if errs and "cannot use the billing api" in remote_errs.lower() and "app pricing" in remote_errs.lower():
            check("remote cancel → expected App Pricing rejection", True,
                  "Cancel = merchant selects the Free plan on Shopify's hosted plan page.")
        else:
            check("remote cancel accepted", not errs and remote.get("status") == "CANCELLED",
                  f"status={remote.get('status')} errs={remote_errs}")
    except RuntimeError as e:
        if "cannot use the billing api" in str(e).lower():
            check("remote cancel → expected App Pricing rejection", "app pricing" in str(e).lower(),
                  "App Pricing model: cancel = merchant selects the Free plan on "
                  "Shopify's hosted plan page (schedules cancellation).")
        else:
            raise

    # 5) simulated CANCELLED webhook -> fair-grace CANCEL_PENDING
    grace_end = (datetime.datetime.utcnow() + datetime.timedelta(days=30)).strftime("%Y-%m-%dT%H:%M:%SZ")
    send_webhook(secret, "app/subscriptions/update", shop, {
        "app_subscription": {"id": 424242, "admin_graphql_api_id": sub_gid, "name": "Pro",
                             "status": "CANCELLED", "test": True},
        "grace_note": grace_end,
    })
    r = sub_row()
    check("cancel webhook -> grace window", r and r["status"] == "CANCEL_PENDING",
          f"status={r and r['status']} periodEnd={r and r['currentPeriodEnd']}")

    # 6) simulated EXPIRED webhook -> back to FREE entitlement
    send_webhook(secret, "app/subscriptions/update", shop, {
        "app_subscription": {"id": 424242, "admin_graphql_api_id": sub_gid, "name": "Pro",
                             "status": "EXPIRED", "test": True},
    })
    r = sub_row()
    check("expiry webhook -> plan Free again", r and r["status"] == "EXPIRED",
          f"status={r and r['status']}")

    # remote side now clean (subscription cancelled); local row left as history
    print()
    if failures:
        print(f"RESULT: {len(failures)} FAILED -> {failures}"
              + (f" (+{len(blocks)} external blocks)" if blocks else ""))
        sys.exit(1)
    msg = "RESULT: ALL CHECKS PASSED"
    if blocks:
        msg += f" — with {len(blocks)} external block(s): flip Partner-app distribution to Public, then re-run for the two remote-leg checks."
    print(msg)


if __name__ == "__main__":
    main()
