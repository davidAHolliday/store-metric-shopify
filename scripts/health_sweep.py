import subprocess, sqlite3, os
os.chdir('/home/hermes/projects/multistore-metrics')

# 1. process/port health
r = subprocess.run(['bash','-c','pgrep -f remix-serve | wc -l; ss -tlnp | grep -c 6833'],capture_output=True,text=True)
print('procs+port:', r.stdout.strip())

# 2. db session
c = sqlite3.connect('prisma/dev.sqlite')
print('sessions:', c.execute('SELECT COUNT(*) FROM Session').fetchone()[0])
row = c.execute('SELECT accessToken FROM Session LIMIT 1').fetchone()

# 3. orders probe
if row:
    open('/tmp/toklive.txt','w').write(row[0])
    tk = row[0]
    r2 = subprocess.run(['bash','scripts/verify_scope.sh'],capture_output=True,text=True)
    print(r2.stdout.strip() or r2.stderr.strip())
else:
    print('no session yet')

# 4. afterAuth tail
r3 = subprocess.run(['bash','-c','grep -E "afterAuth|Creating new session" /tmp/mm_server.log | tail -3'],capture_output=True,text=True)
print(r3.stdout)
