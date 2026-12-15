"""Set state + DOB by directly setting React values on hidden inputs via native setter, then dispatch change; then Submit.

The state dropdown is a hidden input with name dropdown_...; the visible control is a sibling UI.
The DOB picker hidden input is date_picker_.... Both are React-controlled hidden fields — we set
their .value via the native setter and dispatch 'change' (React listens to 'change' for hidden).
Also fill MM/DD/YYYY visible fields (YYYY needs completion first).
"""
import json, urllib.request, websocket, time

targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
tgt = next(t for t in targets if "dscout" in t.get("url", "") or "panelfox" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=20, suppress_origin=True)
mid = [0]

def ev(expr, w=5):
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
    # 1. Complete YYYY field (it's empty — 08 and 14 got set)
    ev("""(function(){const y=document.querySelector('input[placeholder="YYYY"]');
      const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      s.call(y,'1987'); y.dispatchEvent(new Event('input',{bubbles:true})); y.dispatchEvent(new Event('change',{bubbles:true}));
      return y.value;})()""")
    # 2. Try setting hidden inputs directly
    res = ev("""
    (function(){
      const out={};
      const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      const ds=[
        ['dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353','TX'],
        ['date_picker_BE1A06BE-1BE4-431B-A241-1C5EC05DC46B','1987-08-14']
      ];
      for(const [n,v] of ds){
        const el=document.querySelector('input[name="'+n+'"]');
        if(!el){out[n]='missing';continue;}
        setter.call(el,v);
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
        out[n]=el.value;
      }
      return JSON.stringify(out);
    })()
    """, 5)
    print("hidden-set:", res)
    time.sleep(1)
    # 3. Submit
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
    time.sleep(8)
    print("AFTER:", (ev("document.body.innerText.slice(0,700)") or "")[:600])
