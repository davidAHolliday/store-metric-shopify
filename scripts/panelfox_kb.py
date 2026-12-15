"""Real keyboard-typed interactions: focus State input, type 'Tex', wait, choose option from menu;
then birth-date via typing; then submit. Verify each intermediate state."""
import json, urllib.request, websocket, time

targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
tgt = next(t for t in targets if "dscout" in t.get("url", "") or "panelfox" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=20, suppress_origin=True)
mid = [0]

def send(payload, w=6):
    mid[0] += 1
    payload["id"] = mid[0]
    ws.send(json.dumps(payload))
    t0 = time.time()
    while time.time() - t0 < w + 5:
        try:
            m = json.loads(ws.recv())
            if m.get("id") == mid[0]:
                return m.get("result", {}).get("result", {}).get("value", "")
        except Exception:
            continue
    return None

def ev(expr, w=4):
    return send({"method": "Runtime.evaluate", "params": {"expression": expr, "returnByValue": True, "awaitPromise": True}}, w)

def type_text(text):
    for ch in text:
        send({"method": "Input.dispatchKeyEvent", "params": {"type": "keyDown", "text": ch, "key": ch}}, 1)
        send({"method": "Input.dispatchKeyEvent", "params": {"type": "keyUp", "key": ch}}, 1)

def press_enter():
    send({"method": "Input.dispatchKeyEvent", "params": {"type": "rawKeyDown", "key": "Enter", "windowsVirtualKeyCode": 13}}, 1)
    send({"method": "Input.dispatchKeyEvent", "params": {"type": "keyUp", "key": "Enter", "windowsVirtualKeyCode": 13}}, 1)

if __name__ == "__main__":
    # STATE: focus, type Tex, menu shows options, click Texas
    foc = ev("""(function(){
      const spans=[...document.querySelectorAll('span,p,div,label')].filter(e=>/^\\s*State\\s*\\*?\\s*$/.test(e.innerText||''));
      for(const s of spans){
        let block=s.closest('[class*=row],[class*=question],[class*=field],[class*=group]')||s.parentElement;
        const inp=block.querySelector('input');
        if(inp){ inp.scrollIntoView({block:'center'}); inp.click(); inp.focus(); return inp.outerHTML.slice(0,120); }
      }
      return 'nf';
    })()""")
    print("focus:", (foc or "")[:100])
    time.sleep(1)
    type_text("Texas")
    time.sleep(2)
    # menu options now visible?
    menu = ev("JSON.stringify([...document.querySelectorAll('[class*=menu]')].map(m=>m.innerText.replace(/\\n/g,'|').slice(0,150)))", 4)
    print("MENU:", (menu or "")[:200])
    # click Texas in menu
    print("pick:", ev("""(function(){
      const opt=[...document.querySelectorAll('div')].find(d=>d.className && String(d.className).includes('option') && /^Texas$/.test(d.innerText.trim()));
      if(opt){opt.click(); return 'ok';}
      return 'nf';
    })()"""))
    time.sleep(1)
    print("selected-state:", ev("(()=>{const i=[...document.querySelectorAll('input')].find(i=>i.value&&i.value.startsWith('Texas')); return i? i.value:'none';})()"))

    # BIRTH DATE: focus YYYY (or MM) first field, type 08/14/1987
    fok2 = ev("""(function(){
      const mm=document.querySelector('input[placeholder="MM"]');
      if(mm){mm.scrollIntoView({block:'center'}); mm.click(); mm.focus(); return 'mm-focus';}
      return 'nf';
    })()""")
    print("dob:", fok2)
    type_text("08141987")
    time.sleep(1)
    print("dob-val:", ev("JSON.stringify(['MM','DD','YYYY'].map(p=>{const i=document.querySelector('input[placeholder=\"'+p+'\"]'); return i? i.value:'';}))"))
    # hidden date_picker backing value:
    print("picker-hidden:", ev("(()=>{const h=document.querySelector('input[id^=date_picker]'); return h? h.value:'none';})()"))
    # SUBMIT
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
    time.sleep(8)
    print("AFTER:", (ev("document.body.innerText.slice(0,600)") or "")[:500])
