"""Menu DID open (58 options!) but Texas leaf is at y=2124 — BELOW the viewport (756h).
The listbox renders inline, extending down. Solution: scroll the Texas option into view,
re-rect, physical click, verify value, then scroll to Submit & click."""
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

def phys_click(x, y):
    for typ in ("mousePressed", "mouseReleased"):
        mid[0] += 1
        ws.send(json.dumps({"id": mid[0], "method": "Input.dispatchMouseEvent",
                            "params": {"type": typ, "x": int(x), "y": int(y), "button": "left", "clickCount": 1}}))
        time.sleep(0.25)
        try:
            ws.settimeout(0.5)
            while True:
                ws.recv()
        except Exception:
            ws.settimeout(20)

if __name__ == "__main__":
    # menu may have closed after previous submit attempt; reopen if needed
    opened = ev("document.querySelectorAll('[role=option]').length")
    print("opts-now:", opened)
    if not opened:
        r = ev("""(function(){const b=document.querySelector('button[aria-labelledby*="74A0184F"]'); const rc=b.getBoundingClientRect(); return JSON.stringify({x:rc.x+rc.width/2,y:rc.y+rc.height/2});})()""")
        d = json.loads(r)
        phys_click(d["x"], d["y"])
        time.sleep(2)
    # scroll Texas into view (inside listbox or window scroll)
    sc = ev("""
    (function(){
      const els=[...document.querySelectorAll('*')].filter(e=>e.childElementCount===0 && e.textContent.trim()==='Texas');
      if(!els.length) return 'noleaf';
      const el=els[els.length-1];
      el.scrollIntoView({block:'center'});
      const rc=el.getBoundingClientRect();
      return JSON.stringify({x:rc.x+rc.width/2, y:rc.y+rc.height/2});
    })()
    """, 5)
    print("texas-centered:", sc)
    if sc and not str(sc).startswith('no'):
        dd = json.loads(sc)
        phys_click(dd["x"], dd["y"])
        time.sleep(2)
    print("state-final:", ev("document.querySelector('input[name=\"dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353\"]').value"))
    # scroll Submit into view & click
    sb = ev("""
    (function(){
      const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit');
      if(!b) return 'nf';
      b.scrollIntoView({block:'center'});
      const rc=b.getBoundingClientRect();
      return JSON.stringify({x:rc.x+rc.width/2, y:rc.y+rc.height/2});
    })()
    """, 5)
    print("submit-centered:", sb)
    if sb and sb != 'nf':
        sd = json.loads(sb)
        phys_click(sd["x"], sd["y"])
        time.sleep(9)
    print("FINAL:", (ev("document.body.innerText.slice(0,700)") or "")[:600])
