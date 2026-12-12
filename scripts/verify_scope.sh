#!/bin/bash
# Live probe: does the current session token clear orders.json?
cd "$(dirname "$0")/.."
TOKEN=$(python3 -c "
import sqlite3
c=sqlite3.connect('prisma/dev.sqlite')
r=c.execute('SELECT accessToken FROM Session LIMIT 1').fetchone()
print(r[0] if r else '')")
if [ -z "$TOKEN" ]; then echo "NO SESSION - open the app once to mint one"; exit 2; fi
CODE=$(curl -s -o /tmp/o.json -w "%{http_code}" --max-time 20 \
  "https://research-engine.myshopify.com/admin/api/2026-10/orders.json?status=any&limit=3" \
  -H "X-Shopify-Access-Token: $TOKEN")
echo "orders.json -> $CODE"
[ "$CODE" = "200" ] && python3 -c "
import json;d=json.load(open('/tmp/o.json'));print('orders visible:',len(d.get('orders',[])))" \
  || head -c 160 /tmp/o.json; echo
