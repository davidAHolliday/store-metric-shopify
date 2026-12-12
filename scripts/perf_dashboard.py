#!/usr/bin/env python3
"""M4 perf: p50/p95 latency of the /app dashboard loader (single-fetch).

Usage: python3 scripts/perf_dashboard.py [--runs 12]
Hits :6833 with ?shop= <dev store> &_data=routes/app._index which exercises the
full loader (auth fallback -> offline session). Reports ms per request.
"""
import argparse
import json
import statistics
import time
import urllib.request

parser = argparse.ArgumentParser()
parser.add_argument("--runs", type=int, default=12)
parser.add_argument("--shop", default="test-store-basic-ajkorlqy.myshopify.com")
parser.add_argument(
    "--ua", default="Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126 Safari/537.36",
    help="browser-like UA REQUIRED — the SDK 410s non-browser agents (respondToBotRequest)")
args = parser.parse_args()

BASE = "http://localhost:6833"

# resolve a shop if not given: probe offline session via bare /app (server redirects)
shop = args.shop
if not shop:
    req = urllib.request.Request(f"{BASE}/app", headers={"User-Agent": args.ua})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            final = r.geturl()
        shop = final.split("shop=")[-1].split("&")[0]
    except Exception:
        shop = ""
print(f"# shop={shop!r} runs={args.runs}")

times = []
payload_preview = None
for i in range(args.runs):
    url = f"{BASE}/app?shop={shop}&_data=routes%2Fapp._index"
    t0 = time.perf_counter()
    with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": args.ua}), timeout=120) as r:
        body = r.read()
        dt = (time.perf_counter() - t0) * 1000
    if i == 0:
        payload_preview = body[:400]
    times.append(dt)
    print(f"run {i+1:>2}: {dt:7.1f} ms")

times_sorted = sorted(times)
p50 = statistics.median(times_sorted)
p95 = times_sorted[max(0, int(round(0.95 * len(times_sorted))) - 1)]
print(json.dumps({
    "p50_ms": round(p50, 1),
    "p95_ms": round(p95, 1),
    "min_ms": round(min(times), 1),
    "max_ms": round(max(times), 1),
}))
if payload_preview:
    print("# preview:", payload_preview.decode(errors="replace"))
