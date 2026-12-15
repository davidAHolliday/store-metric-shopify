"""Direct-dump every form field with its question context to see true mapping.
The 'heard' question input name may differ from what I assumed."""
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
    # dump each quill-render question + following input
    r = ev("""
    (function(){
      const out=[];
      const qs=[...document.querySelectorAll('.quill-render')];
      for(const q of qs){
        const qt=q.innerText.trim().slice(0,90);
        let el=q.parentElement, found=null;
        for(let i=0;i<6&&el;i++){
          found=el.querySelector('input:not([type=hidden]),select,textarea');
          if(found) break;
          el=el.nextElementSibling||el.parentElement;
        }
        if(found) out.push({q:qt, n:(found.name||found.id||'?').slice(0,42), t:found.type||found.tagName, v:found.value||''});
      }
      return JSON.stringify(out);
    })()
    """, 5)
    data = json.loads(r) if r else []
    for d in data:
        print(f"[{d['t'][:8]:8s}] {d['n']:42s} v={d['v'][:20]:20s} :: {d['q'][:70]}")
