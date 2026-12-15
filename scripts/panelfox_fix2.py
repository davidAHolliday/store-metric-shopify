"""Fix last two required: State (react-select) + How-did-you-hear. Then submit & verify."""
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

def click_xy(x, y):
    ws.send(json.dumps({"id": mid[0] + 1, "method": "Input.dispatchMouseEvent",
                        "params": {"type": "mousePressed", "x": x, "y": y, "button": "left", "clickCount": 1}}))
    ws.send(json.dumps({"id": mid[0] + 2, "method": "Input.dispatchMouseEvent",
                        "params": {"type": "mouseReleased", "x": x, "y": y, "button": "left", "clickCount": 1}}))

if __name__ == "__main__":
    # 1. How-did-you-hear: find exact input inside that question block by anchoring on label text
    print("hear:", ev("""
    (function(){
      const spans=[...document.querySelectorAll('span,p,div,label')].filter(e=>/^\\s*How did you hear about joining The Heard\\?/i.test(e.innerText||''));
      for(const s of spans){
        let block=s.closest('[class*=row],[class*=question],[class*=field],[class*=group]')||s.parentElement;
        const inp=block.querySelector('input[type=text]');
        if(inp){
          const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
          setter.call(inp,'Reddit');
          inp.dispatchEvent(new Event('input',{bubbles:true}));
          inp.dispatchEvent(new Event('change',{bubbles:true}));
          return 'set:'+inp.value;
        }
      }
      return 'nf';
    })()
    """, 4))

    # 2. State react-select: click the combobox input inside State block
    print("state-open:", ev("""
    (function(){
      const spans=[...document.querySelectorAll('span,p,div,label')].filter(e=>/^\\s*State\\s*\\*?\\s*$/.test(e.innerText||''));
      for(const s of spans){
        let block=s.closest('[class*=row],[class*=question],[class*=field],[class*=group]')||s.parentElement;
        const inp=block.querySelector('input');
        if(inp){ inp.click(); inp.focus(); return 'focused'; }
      }
      return 'nf';
    })()
    """, 4))
    time.sleep(2)
    # 3. Now menu should be open; click Texas option
    print("pick:", ev("""
    (function(){
      const opts=[...document.querySelectorAll('div[class*=option],li,[id*=option],[class*=menu] > div')].filter(o=>/^Texas/.test(o.innerText.trim()));
      if(opts.length){opts[0].click(); return 'ok';}
      // fallback: type into the (possibly focused) input then Enter
      const active=document.activeElement;
      if(active && active.tagName==='INPUT'){
        const setter=Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
        setter.call(active,'Texas');
        active.dispatchEvent(new Event('input',{bubbles:true}));
        active.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',keyCode:13,which:13,bubbles:true}));
        return 'typed-enter';
      }
      return 'nf';
    })()
    """, 4))
    time.sleep(2)
    print("state-value:", ev("JSON.stringify(Array.from(document.querySelectorAll('input')).filter(i=>i.value && i.value.includes('Texas')).map(i=>({n:i.name||i.id,v:i.value})))", 4))
    # 4. Submit
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()", 3))
    time.sleep(7)
    print("AFTER:", (ev("document.body.innerText.slice(0,700)", 4) or "")[:600])
