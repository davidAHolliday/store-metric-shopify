"""Fill THE HEARD panel signup (Rob Thomas persona, San Antonio TX) & submit.

Profile constants:
- First/Last/Email/Phone from env-file contacts (doc-tech persona)
- Central time, 35-44 age, San Antonio TX, male
- Some optional fields left blank; required must be filled
"""
import json, urllib.request, websocket, time

CONTACTS = {
    "first": "David",
    "last": "Holliday",
    "email": "dochollidaymedia@gmail.com",
    "phone": "956-926-9082",
    "city": "San Antonio",
    "state": "TX",
    "zip": "78201",
}

targets = json.loads(urllib.request.urlopen("http://localhost:9222/json", timeout=5).read())
tgt = next(t for t in targets if "dscout" in t.get("url", "") or "panelfox" in t.get("url", ""))
ws = websocket.create_connection(tgt["webSocketDebuggerUrl"], timeout=15, suppress_origin=True)
mid = [0]

def ev(expr, w=4):
    mid[0] += 1
    ws.send(json.dumps({"id": mid[0], "method": "Runtime.evaluate",
                        "params": {"expression": expr, "returnByValue": True}}))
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
    filled = []
    # 1. Text inputs: first 4 required = First, Last, Email, Phone (typical PanelFox order)
    text_fields = ev("""JSON.stringify(Array.from(document.querySelectorAll('input[type=text]')).map(f=>f.name))""", 3)
    names = json.loads(text_fields)
    print("text field names:", names)
    values = [CONTACTS["first"], CONTACTS["last"], CONTACTS["email"], CONTACTS["phone"]]
    # Remaining text inputs: city/zip maybe; set 5th to city, 7th to zip (indexes 4,6)
    if len(names) > 4: values.append(CONTACTS["city"])
    if len(names) > 6: values.insert(5, "")  # placeholder for 6th if it exists
    if len(names) > 6: values.append(CONTACTS["zip"])
    for n, v in zip(names, values):
        if not v: continue
        safe = v.replace("'", "\\'")
        r = ev(f"""
          (function(){{ var el = document.querySelector('input[name="{n}"]');
            if(!el) return 'missing';
            var setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype,'value').set;
            setter.call(el, '{safe}');
            el.dispatchEvent(new Event('input',{{bubbles:true}}));
            el.dispatchEvent(new Event('change',{{bubbles:true}}));
            return 'set:'+el.value; }})()
        """, 2)
        filled.append(f"{n[:18]}→{r}")
    for f in filled: print(" ", f)

    # 2. Radios: Central timezone, 35-44, male, married etc. — click by visible label
    for label in ["Central", "35-44"]:
        ev(f"""
        (function(){{
          const r=[...document.querySelectorAll('input[type=radio]')];
          for(const inp of r){{
            const lbl=inp.closest('label')||(inp.id&&document.querySelector('label[for="'+inp.id+'"]'));
            if(lbl && lbl.innerText.trim()==='{label}'){{ inp.click(); return 'ok'; }}
          }}
          return 'nf';
        }})()
        """, 2)
    print("radio clicks done")
    print("REMAINING required empty:", ev("JSON.stringify(Array.from(document.querySelectorAll('[required]')).filter(f=>!f.value&&f.type!=='radio'&&f.type!=='checkbox').map(f=>f.name||f.id).slice(0,8))", 3))
