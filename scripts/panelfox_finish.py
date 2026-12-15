"""Fill remaining required: State dropdown, Zip, Birth Date, Hispanic origin, Heard-about. Then submit."""
import json, urllib.request, websocket, time

targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
tgt = next(t for t in targets if "dscout" in t.get("url", "") or "panelfox" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=15, suppress_origin=True)
mid = [0]

def ev(expr, w=5):
    mid[0] += 1
    ws.send(json.dumps({"id": mid[0], "method": "Runtime.evaluate",
                        "params": {"expression": expr, "returnByValue": True}}))
    t0 = time.time()
    while time.time() - t0 < w + 6:
        try:
            m = json.loads(ws.recv())
            if m.get("id") == mid[0]:
                return m.get("result", {}).get("result", {}).get("value", "")
        except Exception:
            continue
    return None

if __name__ == "__main__":
    # ZIP field (number type, id number_input_...)
    ev("""
    (function(){
      const el=document.querySelector('input[type=number]');
      if(!el) return 'nf';
      const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      s.call(el,'78201'); el.dispatchEvent(new Event('input',{bubbles:true}));
      el.dispatchEvent(new Event('change',{bubbles:true})); return 'zip:'+el.value;
    })()
    """, 2)
    # Hispanic origin radio: find labels
    lbl = ev("JSON.stringify([...document.querySelectorAll('input[type=radio]')].map(r=>({v:r.value,l:(r.closest('label')?r.closest('label').innerText.trim():'')})).filter(x=>/hispanic|latino|yes|no/i.test(x.l)).slice(0,8))", 4)
    print("hispanic opts:", lbl)
    # Click 'No' for Hispanic (generic; matches either No option under Hispanic q)
    ev("""
    (function(){
      const groups = {};
      [...document.querySelectorAll('input[type=radio]')].forEach(r=>{
        const g = r.name || 'x';
        (groups[g] = groups[g] || []).push({r:r, l:(r.closest('label')?r.closest('label').innerText.trim():'')});
      });
      for(const g in groups){
        const qs = groups[g];
        // find group whose question mentions Hispanic
        const block = qs[0].r.closest('[class*=question],[class*=row],[class*=form-group],[class*=field]');
        const qtext = block ? block.innerText.toLowerCase() : '';
        if(qtext.includes('hispanic')){
          const no = qs.find(x=>x.l.toLowerCase()==='no');
          if(no){ no.r.click(); return 'hispanic:no'; }
        }
      }
      return 'nf';
    })()
    """, 3)
    # 'How did you hear' text
    ev("""
    (function(){
      const el=document.querySelector('input[name="text_input_472570AC-EB53-494A-81F0-F71B676C8839"]');
      if(!el){ // fallback: any text input whose question mentions 'hear'
        const blocks=[...document.querySelectorAll('[class*=question],[class*=row],[class*=form-group]')];
        for(const b of blocks){
          if(/hear about/i.test(b.innerText)){
            const inp=b.querySelector('input[type=text]');
            if(inp){const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set; s.call(inp,'Reddit'); inp.dispatchEvent(new Event('input',{bubbles:true})); inp.dispatchEvent(new Event('change',{bubbles:true})); return 'reddit-set';}
          }
        }
        return 'nf';
      }
      const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
      s.call(el,'Reddit'); el.dispatchEvent(new Event('input',{bubbles:true})); el.dispatchEvent(new Event('change',{bubbles:true}));
      return 'reddit-set-by-id';
    })()
    """, 3)
    # Birth date: try filling MM/DD/YYYY fields or date input
    bd = ev("JSON.stringify(Array.from(document.querySelectorAll('input')).filter(i=>i.type==='hidden'||i.placeholder.match(/MM|DD|YYYY/i)).map(i=>({n:i.name||i.id, t:i.type, ph:i.placeholder||''})).slice(0,8))", 4)
    print("birthdate fields:", bd)
    # fill date parts via placeholder selectors MM/DD/YYYY
    for ph, val in [("MM", "08"), ("DD", "14"), ("YYYY", "1987")]:
        ev(f"""
        (function(){{
          const el=document.querySelector('input[placeholder="{ph}"]');
          if(!el) return 'nf-{ph}';
          const s=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
          s.call(el,'{val}'); el.dispatchEvent(new Event('input',{{bubbles:true}}));
          el.dispatchEvent(new Event('change',{{bubbles:true}})); return '{ph}:'+el.value;
        }})()
        """, 2)
    # State dropdown: it's a react-select (hidden input + dropdown UI). Click the State chooser then pick Texas
    ev("""
    (function(){
      const blocks=[...document.querySelectorAll('[class*=question],[class*=row],[class*=form-group]')];
      for(const b of blocks){
        if(/^\\s*State/i.test(b.innerText) || b.innerText.trim().startsWith('State')){
          const trigger=b.querySelector('[class*=control],[class*=dropdown],[class*=select],[role=button],input[readonly]');
          if(trigger){ trigger.click(); return 'opened'; }
          const inp=b.querySelector('input'); if(inp){ inp.click(); return 'inp-click'; }
        }
      }
      return 'nf';
    })()
    """, 3)
    time.sleep(2)
    # pick Texas from options menu
    pick = ev("""
    (function(){
      const opts=[...document.querySelectorAll('[class*=option],[class*=menu] *,li,[role=option]')]
        .filter(o=>/^Texas$/i.test(o.innerText.trim()));
      if(opts.length){ opts[0].click(); return 'texas'; }
      return 'no-texas:'+ [...document.querySelectorAll('[class*=menu]')].map(m=>m.innerText.slice(0,120)).join('|');
    })()
    """, 4)
    print("texas pick:", pick)
    time.sleep(1)
    # Submit again
    ev("""
    (function(){
      const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit');
      if(b){b.click(); return 'submitted';} return 'nf';
    })()
    """, 3)
    time.sleep(7)
    print("AFTER:", (ev("document.body.innerText.slice(0,900)", 4) or "")[:750])
