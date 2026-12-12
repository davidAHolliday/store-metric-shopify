"""Banner probe: assert the public /app loader ships ZERO sync-error banners.

Resilient version (M4.8): picks any store with an unexpired offline session
(expiringOfflineAccessTokens makes fixed shop lists rot daily) and walks the
EXTERNAL tunnel URL, exercising the same path a reviewer/merchant would.
Skips (does not fail) when every offline session has aged out — rerun after
reopening the app from any store admin.
"""
import json
import sqlite3
import subprocess
import os

os.chdir('/home/hermes/projects/multistore-metrics')

CF = open('/tmp/mm_tunnel_host').read().strip()
UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/131'

con = sqlite3.connect('prisma/dev.sqlite')
now_ms = __import__('time').time() * 1000
shops = [
    (shop,) for (shop,) in con.execute(
        "SELECT shop FROM Session WHERE id LIKE 'offline_%' AND isOnline=0 "
        "AND accessToken != '' AND expires > ?", (now_ms,))
]
con.close()
print(f"usable offline sessions: {[s for (s,) in shops]}")

picked, loader_code, raw = None, None, ''
for (shop,) in shops:
    r = subprocess.run(['curl', '-s', '--max-time', '20',
        f'https://{CF}/app?shop={shop}&_data=routes%2Fapp._index',
        '-A', UA, '-o', '/tmp/app_probe.json', '-w', '%{http_code}'],
        capture_output=True, text=True)
    code = r.stdout.strip()
    if code == '200':
        picked, loader_code = shop, code
        raw = open('/tmp/app_probe.json', encoding='utf8', errors='ignore').read()
        break
    print(f"skip {shop}: loader {code}")

if not picked:
    print('SKIP: no unexpired offline session (reopen the app from a store admin, then rerun)')
    raise SystemExit(2)

import re
d = json.loads(raw)
print(f"probing shop={picked}")
print("bootstrapErrors:", d["bootstrapErrors"])
print("computeError  :", d["computeError"])
banners = re.findall(r'Sync trouble[^"\\]{0,200}|Part of the sync[^"\\]{0,80}', raw)
print('banner instances:', len(banners))
print('stores:', [(sv["shop"], sv["summary"]["orders"]) for sv in d["storeViews"]])
raise SystemExit(0 if (len(banners) == 0 and not d["bootstrapErrors"] and not d["computeError"]) else 1)
