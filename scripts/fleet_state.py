import sqlite3, os, subprocess
os.chdir('/home/hermes/projects/multistore-metrics')
c = sqlite3.connect('prisma/dev.sqlite')
print('stores:')
for r in c.execute('SELECT shop, merchantOrgId FROM Store'):
    print(' ', r[0], '|', (r[1] or '')[:45])
r = subprocess.run(['bash','-c','pgrep -f remix-serve | wc -l; ss -tlnp | grep -c 6833; pgrep -f cloudflared | wc -l; python3 scripts/banner_probe.py 2>&1 | grep banner'],capture_output=True,text=True)
print(r.stdout)
