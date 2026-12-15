"""The button rect keeps flipping between y=344 (in-view) and y=1580 (out-of-view).
Something is resetting scroll. Use ONE JS pass: scrollIntoView + getBoundingClientRect
+ dispatch physical click at coords computed INSIDE the same JS (via elementFromPoint trick
won't fire React mouse events properly) — instead: use element.click() directly on the
button (React onClick handlers fire on programmatic .click()).

Earlier .click() attempts on this button didn't open the menu... but maybe they DID and
options render lazily. Test: btn.click() -> wait -> check [role=option] count."""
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
    print("pre-opts:", ev("document.querySelectorAll('[role=option]').length"))
    print("pre-expanded:", ev("document.querySelector('button[aria-labelledby*=\"74A0184F\"]').getAttribute('aria-expanded')"))
    print("click:", ev("document.querySelector('button[aria-labelledby*=\"74A0184F\"]').click() || 'ok'"))
    for wait in (1, 2, 4):
        time.sleep(wait)
        n = ev("document.querySelectorAll('[role=option]').length")
        print(f"opts+{wait}s:", n)
        if n and n != '0':
            break
    print("expanded-now:", ev("document.querySelector('button[aria-labelledby*=\"74A0184F\"]').getAttribute('aria-expanded')"))
    # if open: select Texas by dispatching click on the OPTION element directly
    if ev("document.querySelectorAll('[role=option]').length") not in (0, '0'):
        print("tx-click:", ev("""
        (function(){
          const tx=[...document.querySelectorAll('[role=option]')].find(o=>o.textContent.trim()==='Texas');
          if(!tx) return 'nf';
          tx.click();
          return 'clicked-texas';
        })()
        """, 4))
        time.sleep(2)
        print("STATE:", ev("document.querySelector('input[name=\"dropdown_A3AB9678-DC8C-4F10-9C66-9B35B9490353\"]').value"))
