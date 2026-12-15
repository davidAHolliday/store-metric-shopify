"""Use Puppeteer-style approach: chrome DevTools Protocol Page.captureScreenshot to SEE the state widget,
then physically click 'Choose' at its coords (button found at 719,1580 — but viewport may be smaller).
Get current viewport metrics + button position relative to viewport; scroll it to middle first."""
import json, urllib.request, websocket, time, base64

targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
tgt = next(t for t in targets if "dscout" in t.get("url", "") or "panelfox" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=20, suppress_origin=True)
mid = [0]

def rpc(params, w=8, method="Runtime.evaluate", expression=None):
    mid[0] += 1
    p = params or {}
    if expression:
        p["expression"] = expression
        p["returnByValue"] = True
    ws.send(json.dumps({"id": mid[0], "method": method, "params": p}))
    t0 = time.time()
    while time.time() - t0 < w + 5:
        try:
            m = json.loads(ws.recv())
            if m.get("id") == mid[0]:
                return m.get("result")
        except Exception:
            continue
    return None

def ev(expr, w=6):
    r = rpc(None, w, "Runtime.evaluate", expr)
    return r.get("result", {}).get("value", "") if r else ""

if __name__ == "__main__":
    # viewport metrics
    print("vp:", ev("JSON.stringify({iw:innerWidth, ih:innerHeight, sy:scrollY})"))
    # scroll the Choose button to viewport center, get coords
    r = ev("""
    (function(){
      const btn=[...document.querySelectorAll('button[aria-haspopup=listbox]')].find(b=>b.innerText.includes('Choose'));
      if(!btn) return 'nf';
      const rc0=btn.getBoundingClientRect();
      window.scrollBy(0, rc0.y - innerHeight/2 + 50);
      const rc=btn.getBoundingClientRect();
      return JSON.stringify({x:rc.x+rc.width/2, y:rc.y+rc.height/2, inview: rc.y>0 && rc.y<innerHeight});
    })()
    """, 5)
    print("btn-centered:", r)
    d = json.loads(r)
    # physical mouse click at those viewport coords
    for typ in ("mousePressed", "mouseReleased"):
        rpc({"type": typ, "x": d["x"], "y": d["y"], "button": "left", "clickCount": 1}, 2, "Input.dispatchMouseEvent")
    time.sleep(2)
    # NOW count visible options anywhere in DOM
    print("opts-after-click:", ev("JSON.stringify({lb:document.querySelectorAll('[role=listbox]').length, opt:document.querySelectorAll('[role=option]').length, portalKids:document.body.lastElementChild?document.body.lastElementChild.tagName:'?', menuVisible:[...document.querySelectorAll('[class*=menu],[class*=listbox],[class*=options]')].length})"))
    # screenshot for visual debugging
    shot = rpc({}, 5, "Page.captureScreenshot", None)
    if shot and "data" in shot:
        open("/home/hermes/state_menu.png", "wb").write(base64.b64decode(shot["data"]))
        print("screenshot saved: /home/hermes/state_menu.png")
