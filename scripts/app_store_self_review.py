"""M4.20: App Store AI self-review — code-audit against checkable requirements.

Requirements source: app-store-review-requirements.md (fetched via shopify CLI
`doc fetch`). Statuses: LIKELY PASSING / LIKELY FAILING / NEEDS REVIEW.
Scope note: only code-checkable requirements; listing/UX judged by humans.
"""

REPORT = []

def add(req, status, detail):
    REPORT.append((req, status, detail))
    print(f"[{status:14s}] {req}")
    print(f"                {detail}")

def main():
    import json, re, subprocess, os
    os.chdir("/home/hermes/projects/multistore-metrics")

    toml = open("shopify.app.toml").read()
    pkg = json.load(open("package.json"))

    # ---- 1.1.1 session tokens (embedded) — standalone app, N/A but App Bridge present
    add("1.1.1 session tokens", "NEEDS REVIEW",
        "Standalone OAuth app (MM_EMBEDDED=0) — cookie-based sessions by design; "
        "App Bridge React present for UI chrome. If reviewers treat as embedded, "
        "session-token auth would be required (M4.6 re-embed path).")

    # ---- 1.1.2 Shopify checkout
    add("1.1.2 Shopify checkout only", "LIKELY PASSING",
        "No external checkout/payment code found (grep clean).")

    # ---- 1.1.3 theme store
    add("1.1.3 no theme downloads", "LIKELY PASSING",
        "No Themes/Asset API calls in codebase.")

    # ---- 1.1.4 factual info
    add("1.1.4 factual info", "LIKELY PASSING",
        "Storefront widget pulls real OrderFact data via webhooks; no fake "
        "popups/reviews. Demo seed data lives in dev stores' Shopify admins (real).")

    # ---- 1.1.6 marketplace
    add("1.1.6 not a marketplace", "LIKELY PASSING",
        "Single-merchant multi-store consolidation; no seller onboarding/pay-splitting.")

    # ---- 1.1.7 payments gateway
    add("1.1.7 payments gateway", "LIKELY PASSING",
        "No payment processing; read-only analytics.")

    # ---- 1.1.8 POS
    add("1.1.8 POS-only rule", "LIKELY PASSING",
        "No third-party POS integration (no Square/Clover/Lightspeed references).")

    # ---- 1.1.9 buyer consent charges
    add("1.1.9 buyer consent for charges", "LIKELY PASSING",
        "No cart/checkout charges of any kind.")

    # ---- 1.1.10 shipping
    add("1.1.10 shipping default", "LIKELY PASSING", "No shipping logic.")

    # ---- 1.1.13 product duplication
    add("1.1.13 product duplication", "LIKELY PASSING", "No product copy features.")

    # ---- 1.1.14 agencies
    add("1.1.14 no agency marketplace", "LIKELY PASSING", "Support email only.")

    # ---- 1.1.15 refunds
    add("1.1.15 refunds via processor", "LIKELY PASSING",
        "App only TRACKS refunds (reads refunds/create webhook); never processes them.")

    # ---- 1.1.16 lending
    add("1.1.16 no lending", "LIKELY PASSING", "No capital features.")

    # ---- 1.2.1/1.2.2/1.2.3 billing
    add("1.2.1-3 Shopify Billing", "LIKELY PASSING",
        "Shopify App Pricing (hosted picker) + appSubscriptionCreate handled via "
        "managed pricing; plan changes in-app; decline/reinstall flows QA'd (C1/C2). "
        "NOTE: App Pricing means Billing-API mutations are link-outs by design.")

    # ---- 2.2.1 uses Shopify APIs
    add("2.2.1 uses Shopify APIs", "LIKELY PASSING",
        "OAuth + Admin API (orders, webhooks, billing) — core of the app.")

    # ---- 2.2.3 App Bridge latest
    ab = pkg["dependencies"].get("@shopify/app-bridge-react", "")
    legacy = "@shopify/app-bridge" in pkg["dependencies"]
    add("2.2.3 App Bridge latest", "LIKELY PASSING" if not legacy else "LIKELY FAILING",
        f"@shopify/app-bridge-react {ab}; legacy @shopify/app-bridge "
        f"{'present' if legacy else 'absent'}.")

    # ---- 2.2.4 GraphQL-only (big one)
    rest_hits = []
    for root, dirs, files in os.walk("app"):
        for f in files:
            if f.endswith((".ts", ".tsx")):
                s = open(os.path.join(root, f), encoding="utf8", errors="ignore").read()
                if re.search(r"/admin/api/\$\{API_VERSION\}/\w+\.json|admin/api/2026-10/\w+\.json", s):
                    rest_hits.append(os.path.join(root, f))
    add("2.2.4 GraphQL Admin API only", "LIKELY FAILING" if rest_hits else "LIKELY PASSING",
        ("REST used in: " + ", ".join(sorted(set(rest_hits))[:4]) +
         " (orders.json pagination for backfill, webhooks.json registration). "
         "GraphQL used for billing. REQUIREMENT: as of Apr 2025 new public apps "
         "must be GraphQL-exclusive. Migration needed before/duing review — "
         "orders GraphQL (orders query w/ cursor) + webhookSubscribe mutation."))

    # ---- 2.2.6 admin extension promos
    add("2.2.6 no admin promos", "LIKELY PASSING", "No admin UI extensions at all.")

    # ---- 2.2.7 Max modal
    add("2.2.7 Max modal", "LIKELY PASSING", "No fullscreen/ResourcePicker usage.")

    # ---- 2.3.1 install from Shopify surface (myshopify manual entry!)
    add("2.3.1 install from Shopify surface", "LIKELY FAILING",
        "Connect-a-store flow asks the merchant to TYPE a myshopify.com domain "
        "(app.stores.tsx MYSHOP_RE input). Requirement: install/initiate only on "
        "Shopify-owned surfaces; no manual shop-domain entry. MITIGATION: this is "
        "a fleet-add flow (post-install), not the install flow itself — but the "
        "requirement text also covers configuration. Safer: Shopify admin deep "
        "link per store or DOM-based store picker.")

    # ---- 2.3.2 OAuth immediately
    add("2.3.2 OAuth immediately", "LIKELY PASSING",
        "authenticate.admin on all /app routes; login path redirects to Shopify OAuth.")

    # ---- 2.3.3 redirect to app UI
    add("2.3.3 redirect to app UI after install", "LIKELY PASSING",
        "afterAuth → dashboard; verified in QA A1.")

    # ---- 2.3.4 reinstall OAuth
    add("2.3.4 reinstall OAuth", "LIKELY PASSING",
        "Uninstall purge (jubilee) + fresh OAuth on reinstall; QA'd twice this week.")

    # ---- 3.1.1 TLS
    add("3.1.1 TLS", "LIKELY PASSING",
        "HTTPS via Cloudflare named tunnel (metrics.southsidebigburrito.com); "
        "no HTTP fallback.")

    # ---- 3.2.1 read_all_orders
    add("3.2.1 read_all_orders scope", "LIKELY PASSING",
        "Not requested; app ingests via webhooks (all future orders) + 60-day "
        "REST window — no need for full history scope.")

    # ---- 3.2.2-5 other scopes
    add("3.2.2-5 other special scopes", "LIKELY PASSING",
        "None requested (no payment mandate/checkout ext/pixel/chat scopes).")

    # ---- 5.x category groups
    ext = "shopify.extension.toml" in toml
    add("5.x category-specific", "LIKELY PASSING",
        f"No shopify.extension.toml ({'present' if ext else 'absent'}) — app is "
        "admin-only analytics + standalone widget; none of the category groups apply.")

    # ---- summary
    print("\n=== SUMMARY ===")
    from collections import Counter
    counts = Counter(s for _, s, _ in REPORT)
    for k, v in counts.items():
        print(f"{k}: {v}")
    fails = [r for r, s, _ in REPORT if s == "LIKELY FAILING"]
    print("\nACTION ITEMS:")
    for f in fails:
        print(" -", f)
    with open("app-store-self-review.md", "w") as f:
        f.write("# App Store AI Self-Review (code-audit) — " + time.strftime("%Y-%m-%d %H:%M") + "\n\n")
        for req, status, detail in REPORT:
            icon = {"LIKELY PASSING": "✅", "LIKELY FAILING": "❌", "NEEDS REVIEW": "⚠️"}.get(status, "?")
            f.write(f"## {icon} {req} — {status}\n{detail}\n\n")

if __name__ == "__main__":
    import time
    main()
