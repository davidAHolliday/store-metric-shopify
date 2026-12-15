"""QA C1: load dashboard on named domain, extract plan badge + staleness state."""
import json, urllib.request, websocket, time

URL = "https://metrics.southsidebigburrito.com/app?shop=research-engine.myshopify.com"

def fresh_tab():
    targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
    page = next(t for t in targets if t.get("type") == "page")
    return page["webSocketDebuggerUrl"]

def nav_and_dump(ws_url, url, wait=8):
    ws = websocket.create_connection(ws_url, timeout=20, suppress_origin=True)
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

    out = {
        "url": ev("location.href", 3),
        "title": ev("document.title", 2),
        "text": (ev("document.body.innerText.slice(0,2000)", 4) or "")[:1800],
    }
    ws.close()
    return out

if __name__ == "__main__":
    wsu = fresh_tab()
    d = nav_and_dump(wsu, URL)
    print("URL:", d["url"])
    print("TITLE:", d["title"])
    body = d["text"]
    # plan-related lines
    for line in body.splitlines():
        l = line.strip()
        if any(k in l.lower() for k in ["plan", "scale", "pro", "free", "billing", "token", "sync", "banner", "current"]):
            print("  |", l[:120])
