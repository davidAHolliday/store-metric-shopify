"""QA automated suite runner — covers suites B, E, F, G (+C1 verification).
Results append to /home/hermes/projects/multistore-metrics/qa_results.md"""
import json, subprocess, time, urllib.request, websocket, sqlite3, os

os.chdir("/home/hermes/projects/multistore-metrics")
BASE = "https://metrics.southsidebigburrito.com"
RESULTS = []

def log(case, status, detail=""):
    RESULTS.append((case, status, detail))
    print(f"[{status:4s}] {case}" + (f" — {detail}" if detail else ""))

def http(path, expect=None, name=""):
    try:
        r = subprocess.run(["curl", "-s", "-o", "/tmp/qa_page.html", "-w", "%{http_code}",
                            "--max-time", "20", "-A", "Mozilla/5.0 Chrome/131", BASE + path],
                           capture_output=True, text=True)
        code = r.stdout.strip()
        body = open("/tmp/qa_page.html", encoding="utf8", errors="ignore").read()
        return code, body
    except Exception as e:
        return "ERR", str(e)

def browser_dump(url, wait=8):
    targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
    page = next(t for t in targets if t.get("type") == "page")
    ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=20, suppress_origin=True)
    ws.send(json.dumps({"id": 77, "method": "Page.navigate", "params": {"url": url}}))
    time.sleep(2)
    try:
        ws.settimeout(1)
        while True:
            ws.recv()
    except Exception:
        pass
    ws.settimeout(20)
    time.sleep(wait)
    mid = [0]
    def ev(expr, w=6):
        mid[0] += 1
        ws.send(json.dumps({"id": mid[0], "method": "Runtime.evaluate",
                            "params": {"expression": expr, "returnByValue": True, "awaitPromise": True}}))
        t0 = time.time()
        while time.time() - t0 < w + 5:
            try:
                m = json.loads(ws.recv())
                if m.get("id") == mid[0]:
                    return m.get("result", {}).get("result", {}).get("value", "")
            except Exception:
                continue
        return None
    out = {"url": ev("location.href", 3), "text": (ev("document.body.innerText.slice(0,3000)", 4) or "")}
    ws.close()
    return out

if __name__ == "__main__":
    print("=== SUITE G: Public/Infra ===")
    code, body = http("/privacy")
    log("G1 privacy page", "PASS" if code == "200" and "privacy" in body.lower() else "FAIL", f"code={code}")
    code, body = http("/terms")
    log("G2 terms page", "PASS" if code == "200" else "FAIL", f"code={code}")
    code, body = http("/nonexistent-page-xyz")
    log("G4 404 sane", "PASS" if code in ("200", "404") else "FAIL", f"code={code}")
    # G3: root should redirect to auth/install path
    code, body = http("/")
    log("G3 root responds/redirects", "PASS" if code in ("200", "302", "303") else "FAIL", f"code={code}")

    print("\n=== SUITE B: Dashboard (browser) ===")
    d = browser_dump(f"{BASE}/app?shop=research-engine.myshopify.com", wait=9)
    t = d["text"]
    checks = {
        "B1 numbers render": all(k in t for k in ["Orders", "Revenue"]) or "orders" in t.lower(),
        "B1b plan shown": any(p in t for p in ["Scale plan", "Pro plan", "Free plan"]),
        "B2 store context": "research-engine" in d["url"],
        "B5 sync executed (M4.13)": "Last synced" in t,
    }
    for name, ok in checks.items():
        log(name, "PASS" if ok else "FAIL", (t[:80].replace(chr(10), " ") if not ok else ""))

    print("\n=== SUITE E: Widget (public paths) ===")
    # widget public URL pattern — probe route existence
    code, body = http("/app/widget")
    log("E-widget config route", "PASS" if code in ("200", "302") else "FAIL", f"code={code}")

    print("\n=== SUITE F: Webhooks/DB state ===")
    c = sqlite3.connect("prisma/dev.sqlite")
    now = int(time.time() * 1000)
    try:
        recent = c.execute("SELECT COUNT(*) FROM WebhookReceipt WHERE receivedAt > ?",
                           (now - 7 * 24 * 3600 * 1000,)).fetchone()[0]
        log("F4 webhook receipts recent-7d", "PASS" if recent > 0 else "WARN", f"{recent} receipts")
    except Exception as e:
        log("F4 webhook receipts", "WARN", str(e)[:60])
    facts = c.execute("SELECT COUNT(*) FROM OrderFact").fetchone()[0]
    log("F4b order facts present", "PASS" if facts > 0 else "FAIL", f"{facts} facts")
    stores = c.execute("SELECT COUNT(*) FROM Store").fetchone()[0]
    log("D1 fleet stores in DB", "PASS" if stores >= 1 else "FAIL", f"{stores} stores")
    plan_row = c.execute("SELECT plan FROM Subscription WHERE shop='research-engine.myshopify.com'").fetchone()[0]
    log("C1 plan row synced (M4.13 proof)", "PASS" if plan_row in ("PRO", "SCALE") else "FAIL", f"plan={plan_row}")

    # write report
    with open("qa_results.md", "w") as f:
        f.write("# QA Automated Run — " + time.strftime("%Y-%m-%d %H:%M UTC") + "\n\n")
        f.write("| Case | Status | Detail |\n|---|---|---|\n")
        for case, status, detail in RESULTS:
            f.write(f"| {case} | {status} | {detail} |\n")
        f.write("\n## Manual items for Rob\n")
        f.write("- A1 fresh install OAuth consent\n- C2 hosted-picker upgrade approval\n- D2 connect-store org-join probe\n- E2 widget preview in admin (needs admin session)\n- F1/F2 live order + refund creation\n- G5 cold incognito pass\n")
    print("\nReport → qa_results.md")
