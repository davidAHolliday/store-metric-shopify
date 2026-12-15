"""Open the PanelFox signup form for THE HEARD and map all fields."""
import json, urllib.request, websocket, time

targets = json.loads(urllib.request.urlopen('http://localhost:9222/json', timeout=5).read())
tgt = next(t for t in targets if "betheheard" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=15, suppress_origin=True)
mid = [0]

def ev(expr, w=3):
    mid[0] += 1
    ws.send(json.dumps({"id": mid[0], "method": "Runtime.evaluate",
                        "params": {"expression": expr, "returnByValue": True}}))
    t0 = time.time()
    while time.time() - t0 < w + 5:
        try:
            m = json.loads(ws.recv())
            if m.get("id") == mid[0]:
                return m.get("result", {}).get("result", {}).get("value", "")
        except Exception:
            continue
    return None

def nav(u):
    ws.send(json.dumps({"id": 77, "method": "Page.navigate", "params": {"url": u}}))
    t0 = time.time()
    while time.time() - t0 < 12:
        try:
            m = json.loads(ws.recv())
            if m.get("id") == 77:
                return
        except Exception:
            continue

if __name__ == "__main__":
    nav("https://panelfox.io/panel-profile/4a3f3dbe-3163-43e5-b31c-0b376a75b516/92")
    time.sleep(7)
    print("URL:", ev("location.href", 3))
    print("FIELDS:", ev("JSON.stringify(Array.from(document.querySelectorAll('input,select,textarea,button[type=submit]')).map(f=>({tag:f.tagName,t:f.type,n:f.name||f.id||'',ph:f.placeholder||'',req:f.required,label:(f.labels&&f.labels[0]?f.labels[0].innerText.trim():'')})).slice(0,25))", 4))
    print("TEXT HEAD:", (ev("document.body.innerText.slice(0,700)", 3) or "")[:600])
