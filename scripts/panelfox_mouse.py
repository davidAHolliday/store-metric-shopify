"""Click State Choose at its REAL viewport position (screenshot showed it centered ~y=250).
Compute from boundingClientRect properly — earlier getBoundingClientRect gave 1580 which
suggests the query grabbed a different 'Choose' button (there may be TWO Choose buttons:
State dropdown + country?). List ALL combobox buttons with rects."""
import json, urllib.request, websocket, time, base64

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
    print("buttons:", ev("""JSON.stringify([...document.querySelectorAll('button[aria-haspopup=listbox]')].map(b=>{
      const rc=b.getBoundingClientRect();
      return {label:b.innerText.trim(), labelledby:(b.getAttribute('aria-labelledby')||'').slice(0,10), x:Math.round(rc.x+rc.width/2), y:Math.round(rc.y+rc.height/2)};
    }))"""))
    # the state one is labelledby=element-label-74A0184F...
    r = ev("""
    (function(){
      const btn=document.querySelector('button[aria-labelledby*="74A0184F"]');
      if(!btn) return 'nf';
      const rc=btn.getBoundingClientRect();
      return JSON.stringify({x:rc.x+rc.width/2, y:rc.y+rc.height/2});
    })()
    """)
    print("state-btn-rect:", r)
    if r and r != 'nf':
        d = json.loads(r)
        phys_click(d["x"], d["y"])
        time.sleep(2.5)
        # check for listbox/options ANYWHERE (portals included)
        print("after-open:", ev("JSON.stringify({roles:[...document.querySelectorAll('[role=listbox]')].length, opts:[...document.querySelectorAll('[role=option]')].length, tex:[...document.querySelectorAll('*')].filter(e=>e.childElementCount===0 && e.textContent.trim()==='Texas').length})"))
        # click texas by scanning all leaf nodes named Texas
        tp = ev("""
        (function(){
          const els=[...document.querySelectorAll('*')].filter(e=>e.childElementCount===0 && e.textContent.trim()==='Texas');
          if(!els.length) return 'noleaf';
          const rc=els[els.length-1].getBoundingClientRect();
          return JSON.stringify({x:rc.x+rc.width/2, y:rc.y+rc.height/2});
        })()
        """, 5)
        print("texas-leaf:", tp)
        if tp and not str(tp).startswith('no'):
            dd = json.loads(tp)
            phys_click(dd["x"], dd["y"])
            time.sleep(2)
        print("state-final:", ev("document.querySelector('input[name=\"dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353\"]').value"))
        # submit
        print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.scrollIntoView({block:'center'}); const rc=b.getBoundingClientRect(); return JSON.stringify({x:rc.x+rc.width/2,y:rc.y+rc.height/2});} return 'nf';})()"))
        sb = ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){return JSON.stringify({x:b.getBoundingClientRect().x+b.getBoundingClientRect().width/2, y:b.getBoundingClientRect().y+b.getBoundingClientRect().height/2});} return 'nf';})()")
        print("submit-rect:", sb)
        if sb and sb != 'nf':
            sd = json.loads(sb)
            phys_click(sd["x"], sd["y"])
            time.sleep(9)
        print("FINAL:", (ev("document.body.innerText.slice(0,700)") or "")[:600])
