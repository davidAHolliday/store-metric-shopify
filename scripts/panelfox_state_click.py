"""Final blocker: State. The hidden input got value set but React form validation still rejects.
Try: click the visible State dropdown UI (not hidden input) and select Texas from the popup,
using coordinates from getBoundingClientRect so React registers the interaction."""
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

def click_xy(x, y, eid=None):
    mid[0] += 1
    ws.send(json.dumps({"id": mid[0], "method": "Input.dispatchMouseEvent",
                        "params": {"type": "mousePressed", "x": int(x), "y": int(y), "button": "left", "clickCount": 1}}))
    ws.recv() if False else None
    mid[0] += 1
    ws.send(json.dumps({"id": mid[0], "method": "Input.dispatchMouseEvent",
                        "params": {"type": "mouseReleased", "x": int(x), "y": int(y), "button": "left", "clickCount": 1}}))
    time.sleep(0.4)
    try:
        while True:
            ws.settimeout(0.5)
            ws.recv()
    except Exception:
        ws.settimeout(20)

if __name__ == "__main__":
    # Scroll state block into view & get its dropdown trigger rect
    rect = ev("""
    (function(){
      const spans=[...document.querySelectorAll('span,p,div,label')].filter(e=>/^\\s*State\\s*\\*?\\s*$/.test(e.innerText||''));
      for(const s of spans){
        let block=s.closest('[class*=row],[class*=question],[class*=field],[class*=group]')||s.parentElement;
        // the clickable trigger is usually div with class containing 'control' or a div wrapping the hidden input
        const control=block.querySelector('[class*=control],[class*=Select],[class*=dropdown],[class*=value-container]');
        if(control){
          control.scrollIntoView({block:'center'});
          const r=control.getBoundingClientRect();
          return JSON.stringify({x:r.x+r.width/2, y:r.y+r.height/2, w:r.width, cls:String(control.className).slice(0,80)});
        }
      }
      return 'nf';
    })()
    """, 5)
    print("control:", rect)
    if rect and rect != 'nf':
        d = json.loads(rect)
        click_xy(d["x"], d["y"])
        time.sleep(2)
        # menu options should be rendered in a portal
        menu = ev("JSON.stringify([...document.querySelectorAll('[class*=menu] [class*=option],[class*=option]')].map(o=>o.innerText.trim()).filter(Boolean).slice(0,60))", 5)
        print("menu:", (menu or "")[:300])
        # find Texas option and get its rect, click at coords
        tx = ev("""
        (function(){
          const opts=[...document.querySelectorAll('[class*=option]')].filter(o=>/^Texas$/.test(o.innerText.trim()));
          if(!opts.length) return 'nf';
          const r=opts[0].getBoundingClientRect();
          return JSON.stringify({x:r.x+r.width/2, y:r.y+r.height/2});
        })()
        """, 4)
        print("tx-rect:", tx)
        if tx and tx != 'nf':
            t = json.loads(tx)
            click_xy(t["x"], t["y"])
            time.sleep(2)
        print("state-after:", ev("document.querySelector('input[id^=dropdown]').value"))
        # submit
        print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
        time.sleep(9)
        after = ev("document.body.innerText.slice(0,800)") or ""
        print("AFTER:", after[:650])
