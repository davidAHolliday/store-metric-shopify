import subprocess, sqlite3, os
os.chdir('/home/hermes/projects/multistore-metrics')

# sessions + token probe
c = sqlite3.connect('prisma/dev.sqlite')
n = c.execute('SELECT COUNT(*) FROM Session').fetchone()[0]
print('sessions:', n)
if n:
    tk = c.execute('SELECT accessToken FROM Session LIMIT 1').fetchone()[0]
    open('/tmp/tok.txt','w').write(tk)
    r = subprocess.run(['bash','scripts/verify_scope.sh'],capture_output=True,text=True)
    print(r.stdout.strip())

# server-alive
r2 = subprocess.run(['bash','-c','ss -tlnp | grep -c 6833'],capture_output=True,text=True)
print('port6833:', r2.stdout.strip())

# redirect trace (does /app render now?)
r3 = subprocess.run(['python3','scripts/trace_redirects.py'],capture_output=True,text=True)
print(r3.stdout[:600])
