"""Hofstra Qualtrics screener: fill eligibilty page & advance (browser session persistent)."""
import json, urllib.request, websocket, time

targets = json.loads(urllib.request.urlopen('http://localhost:9222/json', timeout=5).read())
tgt = next(t for t in targets if "qualtrics" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=15, suppress_origin=True)
_mid = [0]

def ev(expr, wait=2):
    _mid[0] += 1
    ws.send(json.dumps({"id": _mid[0], "method": "Runtime.evaluate",
                        "params": {"expression": expr, "returnByValue": True}}))
    t0 = time.time()
    while time.time() - t0 < wait + 4:
        try:
            m = json.loads(ws.recv())
            if m.get("id") == _mid[0]:
                r = m.get("result", {}).get("result", {})
                return r.get("value", r.get("description", ""))
        except Exception:
            continue
    return None

def page_text(n=900, eid=None):
    return (ev(f"document.body.innerText.slice(0,{n})", 3) or "")[:n - 100]

if __name__ == "__main__":
    # Eligibility answers: Q2 male=Y, Q3 18+=Y, Q4 english=Y, Q5 internet=Y,
    # Q6 willing=Y, Q7 psychosis=N, Q8 cognitive=N
    for qid, val in [(2, 1), (3, 1), (4, 1), (5, 1), (6, 1), (7, 2), (8, 2)]:
        ev(f"document.getElementById('QR~QID{qid}~{val}').click()", 1, 1) if False else ev(
            f"document.getElementById('QR~QID{qid}~{val}')?.click(); !!document.getElementById('QR~QID{qid}~{val}')", 1)
    time.sleep(1)
    r = ev("""
    (function(){
      for(const l of document.querySelectorAll('label')){
        if(l.innerText.trim()==='Never'){
          const inp=l.querySelector('input')||document.getElementById(l.htmlFor);
          if(inp){inp.click(); return 'clicked Never';}
        }
      }
      const el=document.getElementById('QR~QID9~1');
      if(el){el.click(); return 'fallback QID9~1';}
      return 'NOT FOUND';
    })()
    """, 3)
    print("suicide-q:", r)
    time.sleep(1)
    ev("document.getElementById('NextButton')?.click()", 3)
    time.sleep(3)
    print("PAGE-NEXT:", page_text(800))
