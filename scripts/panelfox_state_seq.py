"""Click State 'Choose', THEN immediately scroll+click Texas in the SAME session (menu stayed open
last time when we did btn-click then queried options: 58 options rendered). Combine both actions
without any submit-click in between (last attempt's submit click probably closed the menu)."""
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
        time.sleep(0.2)
        try:
            ws.settimeout(0.4)
            while True:
                ws.recv()
        except Exception:
            ws.settimeout(20)

if __name__ == "__main__":
    # STEP 1: open the dropdown
    r1 = ev("""(function(){const b=document.querySelector('button[aria-labelledby*="74A0184F"]');const rc=b.getBoundingClientRect();return JSON.stringify({x:rc.x+rc.width/2,y:rc.y+rc.height/2});})()""")
    print("btn:", r1)
    d1 = json.loads(r1)
    phys_click(d1["x"], d1["y"])
    time.sleep(2)
    print("opts-open:", ev("document.querySelectorAll('[role=option]').length"))
    # STEP 2: scrollIntoView Texas (should work while menu open)
    sc = ev("""
    (function(){
      const els=[...document.querySelectorAll('[role=option]')].filter(o=>o.textContent.trim()==='Texas');
      if(!els.length) return 'noopt';
      const el=els[0];
      el.scrollIntoView({block:'center'});
      const rc=el.getBoundingClientRect();
      return JSON.stringify({x:rc.x+rc.width/2, y:rc.y+rc.height/2});
    })()
    """, 5)
    print("tx:", sc)
    if sc and not str(sc).startswith('no'):
        dd = json.loads(sc)
        # wait a beat so scroll settles, then click
        time.sleep(0.8)
        phys_click(dd["x"], dd["y"])
        time.sleep(2)
    print("STATE SET?:", ev("document.querySelector('input[name=\"dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353\"]').value"))
