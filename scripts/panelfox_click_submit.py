"""Find THE HEARD submit button (may not be type=submit) and click, then capture result."""
import json, urllib.request, websocket, time

targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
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
    # dump all buttons with text
    btns = ev("JSON.stringify(Array.from(document.querySelectorAll('button,input[type=button],a.btn,[role=button]')).map(b=>({t:(b.innerText||b.value||'').trim().slice(0,50), id:b.id, cls:b.className.slice(0,60)})).filter(b=>b.t))", 4)
    print("BUTTONS:", btns)
    r = ev("""
    (function(){
      const cands = [...document.querySelectorAll('button,input[type=button],a,[role=button]')]
        .filter(b=>/submit|join|sign\\s?up|next|continue/i.test(b.innerText||b.value||''));
      if(!cands.length) return 'nocand';
      cands[0].click();
      return 'clicked:'+ (cands[0].innerText||cands[0].value);
    })()
    """, 4)
    print("ACTION:", r)
    time.sleep(7)
    print("AFTER:", (ev("document.body.innerText.slice(0,900)", 4) or "")[:750])
