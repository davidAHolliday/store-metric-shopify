/**
 * PUBLIC /widget/:storeId — embeddable sales ticker (M4 Scale feature).
 *
 * Zero-auth, zero-cookie, cacheable. No Polaris/AppBridge chrome: hosts embed
 * this in an <iframe> (snippet surfaced on /app/widget). Data pulled straight
 * from local fact tables — one store's PUBLIC aggregates only (orders, units,
 * net revenue); nothing identifying beyond the white-label display name.
 */
import type { HeadersFunction, LoaderFunctionArgs } from "@remix-run/node";
import { buildWidgetData, escAttr } from "../lib/widget.server";

export const loader = async ({ params }: LoaderFunctionArgs) => {
  const storeId = Number(params.storeId);
  const data = Number.isInteger(storeId) && storeId > 0 ? await buildWidgetData(storeId) : null;
  if (!data) {
    return new Response(notFoundHtml(), {
      status: 404,
      headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
    });
  }
  return new Response(widgetHtml(data), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      // Brief CDN/host cache so tenant traffic is cheap; fresh numbers ≤60s old.
      "Cache-Control": "public, max-age=60",
      "X-Robots-Tag": "noindex",
      "X-Frame-Options": "ALLOWALL",
    },
  });
};

export const headers: HeadersFunction = () => ({
  "Cache-Control": "public, max-age=60",
});

const fmt = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function widgetHtml(data: NonNullable<Awaited<ReturnType<typeof buildWidgetData>>>): string {
  const { displayName, themeColor, shadedDark, stats } = data;
  const headline = escAttr(displayName);
  const today = stats.today;
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"/>
<meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${headline} — live sales</title>
<style>
  :root { --accent: ${escAttr(themeColor)}; --accent-dark: ${escAttr(shadedDark)}; }
  * { box-sizing: border-box; }
  html,body { margin:0; height:100%; }
  body {
    font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;
    background:linear-gradient(135deg,var(--accent) 0%,var(--accent-dark) 100%);
    color:#fff; display:flex; align-items:center; justify-content:center;
    padding:16px; overflow:hidden;
  }
  .card { text-align:center; max-width:420px; width:100%; }
  .brand { font-size:12px; letter-spacing:.14em; text-transform:uppercase; opacity:.85; margin-bottom:10px; }
  .brand b { display:block; font-size:15px; letter-spacing:0; text-transform:none; opacity:1; margin-top:3px; }
  .net { font-size:42px; font-weight:800; line-height:1.05; text-shadow:0 1px 6px rgba(0,0,0,.18); }
  .cap  { font-size:12px; text-transform:uppercase; letter-spacing:.08em; opacity:.8; margin-top:4px; }
  .grid { display:flex; gap:14px; justify-content:center; margin-top:14px; flex-wrap:wrap; }
  .cell { background:rgba(255,255,255,.14); border-radius:10px; padding:8px 16px; min-width:86px; }
  .cell .v { font-size:18px; font-weight:700; }
  .cell .k { font-size:10px; text-transform:uppercase; letter-spacing:.08em; opacity:.75; }
  .foot { margin-top:14px; font-size:10px; opacity:.7; }
  .pulse { display:inline-block; width:7px; height:7px; border-radius:50%; background:#7dffb2; margin-right:5px; animation:p 2s infinite; vertical-align:1px; }
  @keyframes p { 0%{opacity:1} 50%{opacity:.25} 100%{opacity:1} }
</style></head>
<body>
  <div class="card">
    <div class="brand">Live sales<b>${headline}</b></div>
    <div class="net">${escAttr(today.currency)} ${fmt(today.netRevenue)}</div>
    <div class="cap">net revenue · today (UTC)</div>
    <div class="grid">
      <div class="cell"><div class="v">${today.orders}</div><div class="k">orders today</div></div>
      <div class="cell"><div class="v">${today.units}</div><div class="k">units today</div></div>
      <div class="cell"><div class="v">${stats.last7d.orders}</div><div class="k">orders · 7 days</div></div>
      <div class="cell"><div class="v">${escAttr(stats.last7d.currency)} ${fmt(stats.last7d.netRevenue)}</div><div class="k">net · 7 days</div></div>
    </div>
    <div class="foot"><span class="pulse"></span>synced live from Shopify${data.lastSyncedAt ? ` · last sync ${escAttr(data.lastSyncedAt.slice(0, 16).replace("T", " "))} UTC` : ""} · Powered by MultiStore Metrics</div>
  </div>
</body></html>`;
}

function notFoundHtml(): string {
  return `<!doctype html><html><head><meta charset="utf-8"/><title>Widget not found</title></head>
<body style="font-family:sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;color:#666;">
<p>This sales widget does not exist or the store is no longer connected.</p></body></html>`;
}
