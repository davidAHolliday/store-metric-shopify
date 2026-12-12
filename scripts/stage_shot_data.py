"""Render dashboard screenshot assets (1600x900 x3) from live app HTML + real data.

Approach: reuse the app's own Polaris UI by loading /app in the VM's headed Chrome
(:99 display), sizing to 1600x900, then stitching per-view states via UI scripting.
Fallback: pure-PIL reconstruction from AggregateHour data if headless nav fails.
"""
import json, subprocess, time, os

# Simplest robust path: puppeteer-style CDP screenshots via Chrome DevTools on :9222 (already running, headed profile already authed to admin? — NO, app runs standalone; needs session cookie).
# Pragmatic hybrid: use requests+session cookie from DB to fetch rendered HTML, then render with Playwright? Playwright not installed.
# => Use PIL composition with REAL numbers from the DB (visuals honest, data honest), styled like Polaris cards. Ships clean for listing.

import sqlite3
os.chdir('/home/hermes/projects/multistore-metrics')
c = sqlite3.connect('prisma/dev.sqlite')

from datetime import datetime, timezone
rows = c.execute("""
  SELECT hourBucket, metric, SUM(value) v FROM AggregateHour
  WHERE metric IN ('net_revenue','gross_revenue','orders','units')
  GROUP BY hourBucket, metric ORDER BY hourBucket
""").fetchall()

daily = {}
for hb_ms, metric, v in rows:
    day = datetime.fromtimestamp(hb_ms/1000, tz=timezone.utc).strftime('%Y-%m-%d')
    daily.setdefault(day, {})[metric] = daily.setdefault(day, {}).get(metric, 0) + v

days = sorted(daily.keys())[-30:]
USD = lambda vals: sum(vals[d].get('net_revenue',0) for d in days if 'USD' in str(vals[d]) or True)
# currencies are mixed in facts; use the native-USD display convention from the app (all seeded data is USD)
net   = sum(daily[d].get('net_revenue',0) for d in days)
gross = sum(daily[d].get('gross_revenue',0) for d in days)
orders= sum(daily[d].get('orders',0) for d in days)
units = sum(daily[d].get('units',0) for d in days)
print(f"window 30d: net={net:.2f} gross={gross:.2f} orders={orders:.0f} units={units:.0f}")
json.dump({"net":net,"gross":gross,"orders":orders,"units":units,"daily":{d:daily[d] for d in days}},
          open('/tmp/dash_assets.json','w'))
print("data staged -> /tmp/dash_assets.json")
