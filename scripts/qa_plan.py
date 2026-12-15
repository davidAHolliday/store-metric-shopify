"""Pre-submission QA test plan — regression-focused (each item maps to a historical bug)."""
PLAN = {
    "A. Auth & Access": [
        "A1. Fresh install flow: open app from store admin → OAuth consent → dashboard renders (no loop) [#1,#2]",
        "A2. Re-open after token expiry: no scary banner, INFO tone only if webhooks fresh [#14]",
        "A3. Logout/login cycle: session rebuilds, no oauth_error=same",
    ],
    "B. Dashboard Data": [
        "B1. Numbers render: orders, units, gross (per-currency hint), net [#3]",
        "B2. Multi-store: switch store via ?shop= — context banner shows correct store [#8]",
        "B3. Drilldown + tags filter return correct rows [#3 regression]",
        "B4. CSV export downloads valid file (blob) ",
        "B5. Perf: dashboard interactive < 100ms feel (p95 12.7ms server-side) [#16]",
    ],
    "C. Billing & Plans": [
        "C1. Plan & billing page shows correct current plan (Scale on research-engine) [#7]",
        "C2. Upgrade path: hosted picker opens; approval reflects on return (returned=1) [#7]",
        "C3. Feature gates: Free plan hides paid features; Scale shows all [#7]",
        "C4. Connect-store gate: plan cap enforced on new connections",
    ],
    "D. Stores & Fleet": [
        "D1. Manage stores lists fleet (org A: research-engine + putaway + test-store) [#13]",
        "D2. Connect store: install URL generated; after install appears in list (ORG-JOIN — KNOWN OPEN GAP #13: if installed from target store's admin, check whether it lands in the fleet org or self-anchors)",
        "D3. Disconnect non-viewing store works; disconnect viewing store blocked w/ message",
        "D4. Uninstall purge: store removed from DB, data gone (jubilee)",
    ],
    "E. Widget": [
        "E1. Widget config page loads; theme picker saves",
        "E2. Preview shows live numbers in admin context (M4.9c feed) [#10,#11]",
        "E3. Public widget URL renders for logged-out visitor",
        "E4. Public refresh cadence ≤60s",
    ],
    "F. Webhooks & Sync": [
        "F1. Create test order in a store → appears in dashboard within a minute",
        "F2. Refund → refund metrics update",
        "F3. Recalculate action: full resync, drift detail message",
        "F4. Webhook receipts table filling (recent timestamps)",
    ],
    "G. Public/Legal/Infra": [
        "G1. /privacy 200 + content correct on metrics.southsidebigburrito.com [#12,#17]",
        "G2. /terms 200",
        "G3. Root redirects to install/auth properly [#17]",
        "G4. 404 page sane",
        "G5. Load over fresh incognito (no cache) — everything above re-verified cold",
    ],
}

if __name__ == "__main__":
    n = 0
    for section, items in PLAN.items():
        print(f"\n== {section}")
        for it in items:
            print(f"  {it}")
            n += 1
    print(f"\nTOTAL: {n} test cases")
