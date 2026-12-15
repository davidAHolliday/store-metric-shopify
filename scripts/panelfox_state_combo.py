"""State = combobox button (aria-haspopup=listbox). Click it via real mouse event on its rect,
wait for listbox, click 'Texas' option (role=option) via rect, then submit."""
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

def click(eid, x, y):
    for t in ("mousePressed", "mouseReleased"):
        mid[0] += 1
        ws.send(json.dumps({"id": mid[0], "method": "Input.dispatchMouseEvent",
                            "params": {"type": t, "x": int(x), "y": int(y), "button": "left", "clickCount": 1}}))
        try:
            ws.settimeout(1.0)
            ws.recv()
        except Exception:
            pass
    ws.settimeout(20)

if __name__ == "__main__":
    # 1. scroll into view + rect of the button
    r = ev("""
    (function(){
      const btn=document.querySelector('button[aria-haspopup=listbox][aria-labelledby*="74A0184F"]')
        || [...document.querySelectorAll('button[aria-haspopup=listbox]')].find(b=>b.innerText.includes('Choose'));
      if(!btn) return 'nf';
      btn.scrollIntoView({block:'center'});
      const rc=btn.getBoundingClientRect();
      return JSON.stringify({x:rc.x+rc.width/2, y:rc.y+rc.height/2, label:btn.innerText.trim()});
    })()
    """, 5)
    print("btn:", r)
    d = json.loads(r)
    click(None, d["x"], d["y"])
    time.sleep(2)
    # 2. find Texas option (role=option) + rect
    tx = ev("""
    (function(){
      const opts=[...document.querySelectorAll('[role=option],[class*=option]')].filter(o=>/^Texas$/.test(o.innerText.trim()));
      if(!opts.length) return 'nopt:'+document.querySelectorAll('[role=option]').length;
      const rc=opts[0].getBoundingClientRect();
      return JSON.stringify({x:rc.x+rc.width/2, y:rc.y+rc.height/2});
    })()
    """, 5)
    print("tx:", tx)
    if not str(tx).startswith("nopt") and tx != "nf":
        t = json.loads(tx)
        click(None, t["x"], t["y"])
        time.sleep(2)
    print("state-value:", ev("document.querySelector('input[name=\"dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353\"]').value"))
    # 3. submit
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
    time.sleep(9)
    after = ev("document.body.innerText.slice(0,800)") or ""
    print("AFTER:", after[:650])
