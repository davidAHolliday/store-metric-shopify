"""Map remaining PanelFox/dscout signup fields: labels above each input (question text)."""
import json, urllib.request, websocket, time

targets = json.loads(urllib.request.urlopen('http://localhost:9222/json', timeout=5).read())
tgt = next(t for t in targets if "dscout" in t.get("url", "") or "panelfox" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=15, suppress_origin=True)
mid = [0]

def ev(expr, w=4):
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

if __name__ == "__main__":
    # Walk DOM: for every question block, capture heading/question text + input ids
    qmap = ev("""
    JSON.stringify(Array.from(document.querySelectorAll('[class*=question],[class*=form-group],[class*=field],[class*=row]')).map(g=>{
      const q = g.querySelector('h1,h2,h3,h4,h5,p,label,div[class*=title],span[class*=question]');
      const inp = g.querySelector('input,select,textarea');
      if(q && inp && q.innerText.trim()) return {q:q.innerText.trim().slice(0,140), n:inp.name||inp.id||inp.tagName, t:inp.type||inp.tagName};
      return null;
    }).filter(Boolean).slice(0,40))
    """, 5)
    data = json.loads(qmap) if qmap else []
    for d in data:
        print(f"[{d.get('t','?'):8s}] {d.get('n','')[:52]:52s} :: {d.get('q','')[:110]}")
