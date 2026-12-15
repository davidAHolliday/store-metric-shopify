"""Find what text_input_3B0CFEB2 is asking, fill it, then submit and capture confirmation."""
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
    q = ev("""
    (function(){
      const el = document.querySelector('input[name="text_input_3B0CFEB2-6834-4541-9A36-AFB45D0BA922"]');
      if(!el) return 'missing';
      let node = el.closest('[class*=question],[class*=form-group],[class*=row],[class*=field]') || el.parentElement;
      for(let i=0;i<5 && node;i++){
        const head = node.querySelector('p,span,div,label');
        if(head && head.innerText.trim().length>8) return head.innerText.trim().slice(0,200);
        node = node.parentElement;
      }
      return el.placeholder||'unknown';
    })()
    """, 3)
    print("QUESTION:", q)
    # fill with sensible answer based on question content
    answer = "Google search"
    if q and ("hear" in q.lower() or "reddit" in q.lower()):
        answer = "Reddit"
    ev(f"""
    (function(){{
      var el = document.querySelector('input[name="text_input_3B0CFEB2-6834-4541-9A36-AFB45D0BA922"]');
      if(!el) return 'missing';
      var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      setter.call(el, '{answer}');
      el.dispatchEvent(new Event('input',{{bubbles:true}}));
      el.dispatchEvent(new Event('change',{{bubbles:true}}));
      return 'set:'+el.value;
    }})()
    """, 2)
    time.sleep(1)
    print("still-required-empty:", ev("JSON.stringify(Array.from(document.querySelectorAll('[required]')).filter(f=>!f.value&&f.type!=='radio'&&f.type!=='checkbox').map(f=>f.name||f.id))", 3))
    # gender + age radios need confirming they got set — dump checked radios
    print("checked:", ev("JSON.stringify(Array.from(document.querySelectorAll('input[type=radio]:checked')).map(r=>r.value||r.id))", 3))
    # submit
    r = ev("(function(){const b=document.querySelector('button[type=submit],input[type=submit]'); if(!b) return 'nosubmit'; b.click(); return 'clicked';})()", 3)
    print("submit:", r)
    time.sleep(6)
    print("AFTER:", (ev("document.body.innerText.slice(0,900)", 4) or "")[:700])
