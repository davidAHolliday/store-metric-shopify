"""DIAGNOSE: the First Name field got overwritten to 'Reddit' (see inputs-now).
Meaning my 'How did you hear' targeting hit the FIRST field, not the heard field.
Fix: restore First=David; find heard field by its question text properly using label element positions.
Strategy: querySelectorAll('label') -> find label with text starting 'How did you hear'; then next sibling inputs.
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
    # 1. Restore First Name
    ev("""
    (function(){
      const el=document.querySelector('input[name="text_input_59F21067-01FD-47DB-830E-0CB87C61F4C4"]');
      const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      s.call(el,'David'); el.dispatchEvent(new Event('input',{bubbles:true})); return el.value;
    })()
    """, 2)
    # 2. Find the heard field: dump structure around 'How did you hear' text
    diag = ev("""
    (function(){
      const hits=[];
      const walker=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      while(walker.nextNode()){
        const t=walker.currentNode.textContent.trim();
        if(/how did you hear/i.test(t)){
          hits.push({txt:t.slice(0,80), parentClass:(walker.currentNode.parentElement.className||'').toString().slice(0,80)});
        }
      }
      return JSON.stringify(hits.slice(0,5));
    })()
    """, 4)
    print("hits:", diag)
    # 3. For the LAST hit (the actual form label, not intro text), walk siblings to input
    r = ev("""
    (function(){
      const walker=document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
      let last=null;
      while(walker.nextNode()){
        if(/how did you hear/i.test(walker.currentNode.textContent)) last=walker.currentNode.parentElement;
      }
      if(!last) return 'nf';
      let node=last;
      for(let hop=0; hop<8 && node; hop++){
        // look for input in this node's descendants OR next siblings
        let scope=node;
        for(let s=0;s<4&&scope;s++){
          const inp=scope.querySelector && scope.querySelector('input[type=text],input:not([type])');
          if(inp) return {name:inp.name||inp.id, val:inp.value, cls:(scope.className||'').toString().slice(0,50)};
          scope=scope.nextElementSibling||null;
        }
        node=node.parentElement;
      }
      return 'noinput';
    })()
    """, 4)
    print("heard-field:", r)
    # 4. Set it
    if r and isinstance(r, dict) and r.get("name"):
        ev(f"""
        (function(){{
          const el=document.querySelector('input[name="{r["name"]}"]')||document.getElementById("{r["name"]}");
          if(!el) return 'missing';
          const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
          s.call(el,'Reddit');
          el.dispatchEvent(new Event('input',{{bubbles:true}}));
          el.dispatchEvent(new Event('change',{{bubbles:true}}));
          return 'set:'+el.value;
        }})()
        """, 3)
    # 5. Confirm state TX still set (hidden)
    print("state-hidden:", ev("document.querySelector('input[id^=dropdown]').value"))
    print("dob-hidden:", ev("document.querySelector('input[id^=date_picker]').value"))
    # 6. Submit
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
    time.sleep(9)
    print("FINAL:", (ev("document.body.innerText.slice(0,700)") or "")[:600])
