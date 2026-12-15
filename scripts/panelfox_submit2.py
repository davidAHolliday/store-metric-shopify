"""STATE = TEXAS SET! Now submit: scroll Submit into view, programmatic click, capture result."""
import json, urllib.request, websocket, time

targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
tgt = next(t for t in targets if "dscout" in t.get("url", "") or "panelfox" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=20, suppress_origin=True)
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

if __name__ == "__main__":
    # verify all required fields have values first
    print("empty-required:", ev("JSON.stringify(Array.from(document.querySelectorAll('[required]')).filter(f=>!f.value && f.type!=='radio' && f.type!=='checkbox').map(f=>f.name))"))
    print("checked-radios:", ev("JSON.stringify([...document.querySelectorAll('input[type=radio]:checked')].map(r=>r.value))"))
    # submit
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); b.scrollIntoView({block:'center'}); b.click(); return 'ok';})()"))
    time.sleep(10)
    after = ev("document.body.innerText.slice(0,900)") or ""
    print("RESULT:", after[:750])
