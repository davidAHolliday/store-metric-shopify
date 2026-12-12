import subprocess, re

CF = open('/tmp/mm_tunnel_host').read().strip()
BASE = 'https://' + CF
HOSTB64 = 'YWRtaW4uc2hvcGlmeS5jb20vc3RvcmUvcmVzZWFyY2gtZW5naW5l'

def chase(url, label, hops=6):
    print('== ' + label)
    for i in range(hops):
        r = subprocess.run(['curl','-s','-D','-','-o','/dev/null','--max-time','15',
                            '-A','Mozilla/5.0 (Windows NT 10.0) Chrome/131','-L','--max-redirs','0',url],
                           capture_output=True, text=True)
        loc = [l for l in r.stdout.splitlines() if l.lower().startswith('location')]
        code = [l for l in r.stdout.splitlines() if l.upper().startswith('HTTP')]
        print(f'h{i}: {code[0] if code else "?"} -> {loc[0] if loc else "(body)"}')
        if not loc: break
        nxt = loc[0].split(': ',1)[1].strip()
        url = nxt if nxt.startswith('http') else BASE + nxt

chase(BASE + '/app?shop=research-engine.myshopify.com', 'starting at /app')
chase(BASE + '/', 'starting at /')
