import sqlite3, os
os.chdir('/home/hermes/projects/multistore-metrics')
c=sqlite3.connect('prisma/dev.sqlite')
print('OrderFact:', c.execute('SELECT COUNT(*) FROM OrderFact').fetchone()[0])
print('RefundFact:', c.execute('SELECT COUNT(*) FROM RefundFact').fetchone()[0])
print('AggregateHour rows:', c.execute('SELECT COUNT(*) FROM AggregateHour').fetchone()[0])
for r in c.execute('SELECT metric, SUM(value) FROM AggregateHour GROUP BY metric'):
    print(' ', r)
