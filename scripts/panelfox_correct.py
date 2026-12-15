"""Everything now mapped correctly. Real issues:
1. First Name = 'Reddit' (needs David)
2. City = 'Reddit' (needs San Antonio)  
3. County = 78201 (needs Bexar)
4. Age radio = 'Under 18' (needs 35-44) — earlier clicks hit wrong; radio value 1 = Under 18
5. Birth Date = only MM/DD visible set, need hidden date picker set
6. State hidden = empty (TX got reset)
7. 'How did you hear' = text_input_472570AC is a TEXT input with radio-style value... it's v=1?? Actually shows v='1' because radio inside that group. The text input name text_input_472570AC is separate.
Fix all in ONE atomic pass, then submit. Use CORRECT names from this dump."""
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

if __name__ == "__main__":
    r = ev("""
    (function(){
      const out={};
      const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      function set(el,v){
        setter.call(el,v);
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
        el.dispatchEvent(new Event('blur',{bubbles:true}));
      }
      function byName(n){ return document.querySelector('input[name="'+n+'"]'); }
      // 1. Fix First Name
      set(byName('text_input_59F21067-01FD-47DB-830E-0CB87C61F4C4'),'David');
      out.first=byName('text_input_59F21067-01FD-47DB-830E-0CB87C61F4C4').value;
      // 2. Fix City
      set(byName('text_input_3B0CFEB2-6834-4541-9A36-AFB45D0BA922'),'San Antonio');
      out.city=byName('text_input_3B0CFEB2-6834-4541-9A36-AFB45D0BA922').value;
      // 3. Fix County
      set(byName('text_input_365D59A1-1938-4A97-A3C4-2FAC7442A051'),'Bexar');
      out.county=byName('text_input_365D59A1-1938-4A97-A3C4-2FAC7442A051').value;
      // 4. Fix Age radio: find 35-44 in that group
      const ageGroup=[...document.querySelectorAll('input[name="radiobuttons_C730FB67-D5C5-4519-99EE-D7264920582F"]')];
      for(const r of ageGroup){
        const lbl=(r.closest('label')?r.closest('label').innerText.trim():'');
        if(lbl==='35-44'){ r.click(); out.age='35-44-clicked'; break; }
      }
      // 5. State hidden
      set(byName('dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353'),'TX');
      out.state=document.querySelector('input[name="dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353"]').value;
      // 6. DOB hidden
      set(byName('date_picker_BE1A06BE-1BE4-431B-A241-1C5EC05DC46B'),'1987-08-14');
      out.dob=document.querySelector('input[name="date_picker_BE1A06BE-1BE4-431B-A241-1C5EC05DC46B"]').value;
      // 7. Heard: text_input_472570AC... check actual type
      const heard=byName('text_input_472570AC-EB53-494A-81F0-F71B676C8839');
      if(heard && heard.type==='text'){ set(heard,'Reddit'); out.heard=heard.value; }
      else { out.heardType=heard? heard.type : 'missing'; }
      return JSON.stringify(out);
    })()
    """, 6)
    print("fixes:", r)
    time.sleep(1)
    # Submit
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
    time.sleep(9)
    after = ev("document.body.innerText.slice(0,800)") or ""
    print("AFTER:", after[:650])
