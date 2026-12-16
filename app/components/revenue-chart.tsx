/**
 * M4.16 — Revenue trend chart (inline SVG, dependency-free).
 *
 * Bars for net revenue by day over the selected date range. Currency-aware
 * y-axis; graceful degenerate states (empty, single day). Pure presentational
 * component over DailyRow[] — same data the drilldown table already shows.
 */
import type { DailyRow } from "./dashboard-ui";

export interface RevenueChartProps {
  rows: DailyRow[];
  currency: string;
  height?: number;
}

function niceMax(v: number): number {
  if (v <= 0) return 1;
  const mag = Math.pow(10, Math.floor(Math.log10(v)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= v) ?? 10 * mag;
  return step;
}

function shortDay(iso: string): string {
  // "2026-12-15" -> "Dec 15"
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso.slice(5);
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
}

export function revenueChartSvg(rows: DailyRow[], currency: string, height = 220) {
  const data = rows.filter((r) => Number.isFinite(r.netRevenue));
  const W = 1000;
  const H = height;
  const PAD_L = 64;
  const PAD_R = 16;
  const PAD_T = 18;
  const PAD_B = 34;
  const plotW = W - PAD_L - PAD_R;
  const plotH = H - PAD_T - PAD_B;

  if (data.length === 0) {
    return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="No revenue data for this range"><text x="${W / 2}" y="${H / 2}" text-anchor="middle" fill="#8a9bb0" font-family="inherit" font-size="16">No revenue in this date range</text></svg>`;
  }

  const max = niceMax(Math.max(...data.map((r) => Math.max(r.netRevenue, 0))));
  const n = data.length;
  const slot = plotW / n;
  const barW = Math.max(4, Math.min(48, slot * 0.62));
  const y = (v: number) => PAD_T + plotH - (Math.max(v, 0) / max) * plotH;

  // y-axis gridlines (0, half, max)
  const gridVals = [0, max / 2, max];
  const fmt = (v: number) =>
    v >= 1000 ? `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k` : Math.round(v).toString();

  const bars = data
    .map((r, i) => {
      const x = PAD_L + i * slot + (slot - barW) / 2;
      const yTop = y(r.netRevenue);
      const barH = Math.max(0, PAD_T + plotH - yTop);
      const labelEvery = Math.ceil(n / 12);
      const showLabel = n <= 12 || i % labelEvery === 0;
      return `
    <rect x="${x.toFixed(1)}" y="${yTop.toFixed(1)}" width="${barW.toFixed(1)}" height="${barH.toFixed(1)}" rx="3" fill="#2c6ecb">
      <title>${shortDay(r.day)}: ${r.orders} orders, ${currency} ${r.netRevenue.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} net</title>
    </rect>
    ${showLabel ? `<text x="${(x + barW / 2).toFixed(1)}" y="${H - 12}" text-anchor="middle" fill="#6b7c93" font-size="12">${shortDay(r.day)}</text>` : ""}`;
    })
    .join("");

  const gridLines = gridVals
    .map((v) => {
      const gy = y(v).toFixed(1);
      return `<line x1="${PAD_L}" y1="${gy}" x2="${W - PAD_R}" y2="${gy}" stroke="#e3e8ee" stroke-width="1"/>
              <text x="${PAD_L - 8}" y="${Number(gy) + 4}" text-anchor="end" fill="#8a9bb0" font-size="12">${currency} ${fmt(v)}</text>`;
    })
    .join("");

  return `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Net revenue by day" style="width:100%;height:auto;font-family:inherit">${gridLines}${bars}</svg>`;
}

export function RevenueChart({ rows, currency, height = 220 }: RevenueChartProps) {
  const svg = revenueChartSvg(rows, currency, height);
  return (
    <div
      style={{ width: "100%" }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
