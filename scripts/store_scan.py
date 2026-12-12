import sqlite3, os, subprocess
os.chdir('/home/hermes/projects/multistore-metrics')
c = sqlite3.connect('prisma/dev.sqlite')
print('connected stores:')
for r in c.execute('SELECT id, shop, merchantOrgId, lastSyncedAt IS NOT NULL FROM Store'):
    print(' ', r)
print('facts per store:')
for r in c.execute('SELECT storeId, COUNT(*) FROM OrderFact GROUP BY storeId'):
    print(' ', r)
print('subscriptions:')
for r in c.execute('SELECT shop, plan, status FROM Subscription'):
    print(' ', r)
print('servers:', subprocess.run(['bash','-c','pgrep -f remix-serve | wc -l; ss -tlnp | grep -c 6833; git log --oneline | head -1'],capture_output=True,text=True).stdout)
