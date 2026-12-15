"""State field forensic: dump the HTML structure around the State question to see the real widget."""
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
    html = ev("""
    (function(){
      const el=document.querySelector('input[name="dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353"]');
      if(!el) return 'missing';
      let node=el;
      for(let i=0;i<4;i++) node=node.parentElement;
      return node.outerHTML.slice(0,2500);
    })()
    """, 5)
    print((html or "")[:2300])
