#!/usr/bin/env python3
"""Widen the persisted dashboard view to the last 30 days (owner QA comfort)."""
import json
import sqlite3
from datetime import datetime, timedelta, timezone

NOW = datetime.now(timezone.utc)
payload = {
    "start": (NOW - timedelta(days=30)).replace(hour=0, minute=0, second=0, microsecond=0).isoformat().replace("+00:00", "Z"),
    "end": NOW.isoformat().replace("+00:00", "Z"),
    "preset": "30d",
    "tagsInclude": [],
    "tagsExclude": [],
}
con = sqlite3.connect("prisma/dev.sqlite")
con.execute(
    "INSERT INTO ViewSetting (shop, view, payload, updatedAt) VALUES (?,?,?,CURRENT_TIMESTAMP) "
    "ON CONFLICT(shop, view) DO UPDATE SET payload=excluded.payload, updatedAt=CURRENT_TIMESTAMP",
    ("research-engine.myshopify.com", "dashboard", json.dumps(payload)),
)
con.commit()
con.close()
print("view window set to 30d:", payload["start"], "->", payload["end"])
