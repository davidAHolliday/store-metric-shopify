"""QA F-fix: trigger recalc-store for stores 11 & 12 via authenticated action (browser context)."""
import json, urllib.request, websocket, time

BASE = "https://metrics.southsidebigburrito.com"

targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
page = next(t for t in targets if t.get("type") == "page")
ws = websocket.create_connection(page["webSocketDebuggerUrl"], timeout=25, suppress_origin=True)
mid = [0]

def ev(expr, w=8):
    mid[0] += 1
    ws.send(json.dumps({"id": mid[0], "method": "Runtime.evaluate",
                        "params": {"expression": expr, "returnByValue": True, "awaitPromise": True}}))
    t0 = time.time()
    while time.time() - t0 < w + 8:
        try:
            m = json.loads(ws.recv())
            if m.get("id") == mid[0]:
                return m.get("result", {}).get("result", {}).get("value", "")
        except Exception:
            continue
    return None

def nav(url, wait=6):
    ws.send(json.dumps({"id": 77, "method": "Page.navigate", "params": {"url": url}}))
    time.sleep(2)
    try:
        ws.settimeout(1)
        while True:
            ws.recv()
    except Exception:
        pass
    ws.settimeout(25)
    time.sleep(wait)

if __name__ == "__main__":
    # The dashboard UI has Recalculate buttons per store card. Visit dashboard,
    # find store cards, click each Recalculate button programmatically.
    nav(f"{BASE}/app?shop=research-engine.myshopify.com", wait=9)
    # list store cards + buttons
    info = ev("""JSON.stringify(Array.from(document.querySelectorAll('button')).map(b=>b.innerText.trim()).filter(t=>/recalc/i.test(t)).slice(0,8))""", 4)
    print("recalc buttons:", info)
    # click each recalc button, waiting between
    for i in range(4):
        r = ev(f"""
        (function(){{
          const btns=[...document.querySelectorAll('button')].filter(b=>/recalculate/i.test(b.innerText));
          if(btns.length>{i}){{ btns[{i}].click(); return 'clicked-'+{i}; }}
          return 'none-'+{i};
        }})()
        """, 3)
        print(r)
        time.sleep(12)  # let fetcher finish (full resync takes a bit)
    # check results
    time.sleep(5)
    txt = ev("document.body.innerText.slice(0,2500)", 5) or ""
    for line in txt.splitlines():
        if any(k in line.lower() for k in ["rechecked", "sync", "order", "store:", "drift"]):
            print("  |", line.strip()[:130])
