"""Last blocker: 'How did you hear' field — earlier set didn't stick (probably wrong field targeted).
Inspect ALL text inputs with values now, and target the one adjacent to the How-did-you-hear label.
Then submit and confirm final success screen."""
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
    print("inputs-now:", ev("""JSON.stringify(Array.from(document.querySelectorAll('input[type=text],input[type=number]')).map(i=>({n:(i.name||i.id||'?').slice(0,20), v:i.value, req:i.required})))"""))
    # Fill every visible EMPTY text input that sits near a label mentioning hear/about — generous fill
    r = ev("""
    (function(){
      const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      const done=[];
      // grab all question-ish containers
      const all=document.querySelectorAll('*');
      // simpler: iterate text inputs; climb 3 parents; if 'hear' in text -> fill
      for(const inp of document.querySelectorAll('input[type=text]')){
        let p=inp, hit=false;
        for(let i=0;i<4&&p;i++){ if(p.innerText && /hear about/i.test(p.innerText)){hit=true;break;} p=p.parentElement; }
        if(hit && !inp.value){
          setter.call(inp,'Reddit');
          inp.dispatchEvent(new Event('input',{bubbles:true}));
          inp.dispatchEvent(new Event('change',{bubbles:true}));
          done.push(inp.name.slice(0,20)+':'+inp.value);
        }
      }
      return JSON.stringify(done);
    })()
    """, 4)
    print("filled:", r)
    # Also fix: earlier we may have filled a *different* input. Print all values again:
    print("final-values:", ev("JSON.stringify(Array.from(document.querySelectorAll('input[type=text]')).map(i=>({n:(i.name||'').slice(-8),v:i.value})))"))
    # Submit
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
    time.sleep(8)
    print("FINAL:", (ev("document.body.innerText.slice(0,800)") or "")[:650])
