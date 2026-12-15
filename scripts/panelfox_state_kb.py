"""State combo: after clicking 'Choose', options likely render in a PORTAL at body root
with role=listbox. Screenshot + dump portals. Also try keyboard: focus button, Enter,
ArrowDown to Texas, Enter."""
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

def key(key, code=None, vk=None):
    mid[0] += 1
    ws.send(json.dumps({"id": mid[0], "method": "Input.dispatchKeyEvent",
                        "params": {"type": "rawKeyDown", "key": key,
                                   "windowsVirtualKeyCode": vk or (13 if key == "Enter" else 40 if key == "ArrowDown" else 0),
                                   "code": code or key}}))
    mid[0] += 1
    ws.send(json.dumps({"id": mid[0], "method": "Input.dispatchKeyEvent",
                        "params": {"type": "keyUp", "key": key,
                                   "windowsVirtualKeyCode": vk or (13 if key == "Enter" else 40 if key == "ArrowDown" else 0),
                                   "code": code or key}}))
    time.sleep(0.3)

if __name__ == "__main__":
    # focus the Choose button via JS, then keyboard-walk
    print("focus:", ev("""
    (function(){
      const btn=[...document.querySelectorAll('button[aria-haspopup=listbox]')].find(b=>b.innerText.includes('Choose'));
      if(!btn) return 'nf';
      btn.scrollIntoView({block:'center'});
      btn.focus();
      return 'focused:'+document.activeElement.tagName;
    })()
    """, 4))
    time.sleep(1)
    key("Enter")   # open listbox
    time.sleep(2)
    # what rendered?
    print("listbox:", ev("JSON.stringify({lb:document.querySelectorAll('[role=listbox]').length, opts:document.querySelectorAll('[role=option]').length, sample:[...document.querySelectorAll('[role=option]')].slice(0,3).map(o=>o.innerText.trim())})"))
    # type-ahead: 'T' jumps to Texas region; then Enter selects
    for ch in ["T", "e", "x"]:
        key(ch, ch, ord(ch.upper()))
        time.sleep(0.15)
    time.sleep(1)
    print("after-type:", ev("JSON.stringify([...document.querySelectorAll('[role=option]')].filter(o=>o.getAttribute('aria-selected')=='true').map(o=>o.innerText.trim()))"))
    key("Enter")   # select
    time.sleep(2)
    print("state-value:", ev("document.querySelector('input[name=\"dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353\"]').value"))
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
    time.sleep(9)
    after = ev("document.body.innerText.slice(0,800)") or ""
    print("AFTER:", after[:650])
