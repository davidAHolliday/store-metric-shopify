import json, urllib.request, time

targets = json.loads(urllib.request.urlopen('http://localhost:9222/json', timeout=5).read())
tgt = next(t for t in targets if "reddit" in t.get("url", "") and t.get("type") == "page")
print("tab URL:", tgt["url"][:90])
print("tab title:", tgt["title"])

# Use CDP HTTP 'json/list' won't eval — need websocket. Try requests/websocket-client availability:
try:
    import websocket
    print("websocket-client AVAILABLE")
    ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=12)
    import json as J
    ws.send(J.dumps({"id": 1, "method": "Runtime.evaluate",
                     "params": {"expression": "document.body.innerText.slice(0,2500)",
                                "returnByValue": True}}))
    for _ in range(6):
        m = J.loads(ws.recv())
        if m.get("id") == 1:
            print("=== BODY ===")
            print(m["result"]["result"]["value"][:2200])
            ws.send(J.dumps({"id": 2, "method": "Runtime.evaluate",
                             "params": {"expression":
                                "JSON.stringify(Array.from(document.querySelectorAll('a')).map(a=>a.href).filter(h=>!h.includes('reddit.com')))",
                                "returnByValue": True}}))
            for _2 in range(8):
                m2 = J.loads(ws.recv())
                if m2.get("id") == 2:
                    print("=== LINKS ===")
                    for l in (m2["result"]["result"]["value"] or [])[:14]:
                        print(" ", l)
                    break
            break
except ImportError:
    print("websocket-client NOT installed — pip install needed")
