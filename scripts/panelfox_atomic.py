"""Two problems resolved in one pass:
1. State + DOB hidden values got wiped (React re-render on failed submit resets them).
2. 'How did you hear' question text lives in a .quill-render block — the associated
   input is text_input_472570AC-EB53-494A-81F0-F71B676C8839 (from earlier question map,
   [radio] text_input_472570AC — actually a text input, mapped earlier).
So: fill ALL THREE right before submit in one JS tick, then click Submit immediately."""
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
    # Single atomic fill: heard + state + dob + click submit, all inside one JS execution
    r = ev("""
    (function(){
      const out={};
      const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      function set(el,v){
        setter.call(el,v);
        el.dispatchEvent(new Event('input',{bubbles:true}));
        el.dispatchEvent(new Event('change',{bubbles:true}));
      }
      // heard field
      const heard=document.querySelector('input[name="text_input_472570AC-EB53-494A-81F0-F71B676C8839"]');
      if(heard){ set(heard,'Reddit'); out.heard=heard.value; }
      // state + dob hidden
      const st=document.querySelector('input[id^="dropdown_"]');
      if(st){ set(st,'TX'); out.state=st.value; }
      const db=document.querySelector('input[id^="date_picker"]');
      if(db){ set(db,'1987-08-14'); out.dob=db.value; }
      // submit
      const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit');
      if(b){ b.click(); out.submit='clicked'; }
      return JSON.stringify(out);
    })()
    """, 5)
    print("atomic:", r)
    time.sleep(9)
    after = ev("document.body.innerText.slice(0,800)") or ""
    print("AFTER:", after[:650])
