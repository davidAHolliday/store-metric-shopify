"""'How did you hear' is a RADIO group, not text. Dump its options and click one."""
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
    opts = ev("""
    JSON.stringify([...document.querySelectorAll('input[name="radiobuttons_14C0BBAC-FA84-4A66-97E4-A99105234742"],
      input[name*="text_input_472570AC"], input[type=radio]')].map(r=>({
        n:(r.name||'').slice(0,40),
        v:r.value,
        l:(r.closest('label')?r.closest('label').innerText.trim():'')
      })).filter(x=>x.n.includes('472570AC')).slice(0,12))
    """, 5)
    print("heard-options:", opts)
    # click the 'Reddit' option if exists, else first option
    r = ev("""
    (function(){
      const group=[...document.querySelectorAll('input[type=radio]')].filter(r=>r.name.includes('472570AC'));
      if(!group.length) return 'nf';
      const red=group.find(r=>{const l=r.closest('label'); return l && /reddit/i.test(l.innerText);});
      const target=red||group[0];
      target.click();
      return 'clicked:'+(target.closest('label')?target.closest('label').innerText.trim():target.value);
    })()
    """, 4)
    print("pick:", r)
    time.sleep(1)
    print("submit:", ev("(function(){const b=[...document.querySelectorAll('button')].find(x=>x.innerText.trim()==='Submit'); if(b){b.click(); return 'ok';} return 'nf';})()"))
    time.sleep(9)
    after = ev("document.body.innerText.slice(0,900)") or ""
    print("AFTER:", after[:700])
