/**
 * M4 Scale feature: daily email digest.
 *
 * Pipeline (route /digest/run?secret=…):
 *   1. compileDigest   — per-store numbers for one UTC day, straight from
 *                        OrderFact/RefundFact (indexed windows, refund
 *                        attribution identical to the dashboard loader).
 *   2. renderDigestHtml— dependency-free responsive HTML table.
 *   3. sendDigest      — Resend → Mailgun → none (RENDER_ONLY when neither
 *                        key is configured; SMTP wiring docs in runbook §4).
 *   4. DigestRun row   — one per digestDate: audit trail + dry-run artifact.
 */
import prisma from "../db.server";
import { refundTotalsByOrder, type FactLike, type RefundLike } from "./aggregation";

// ---------------------------------------------------------------------------
// compile
// ---------------------------------------------------------------------------

export interface DigestStoreRow {
  storeId: number;
  shop: string;
  displayName: string;
  orders: number;
  units: number;
  grossRevenue: number;
  refundedAmount: number;
  netRevenue: number;
  currency: string;
  lastSyncedAt: string | null;
}

export interface DigestReport {
  digestDate: string; // YYYY-MM-DD (UTC)
  windowStartIso: string;
  windowEndIso: string;
  storeRows: DigestStoreRow[];
  totals: Pick<DigestStoreRow, "orders" | "units" | "grossRevenue" | "refundedAmount" | "netRevenue">;
}

/** UTC bounds of [day 00:00, next day 00:00) for a YYYY-MM-DD string. */
export function utcDayBounds(digestDate: string): { start: Date; end: Date } {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(digestDate)) {
    throw new Error("digestDate must be YYYY-MM-DD");
  }
  const start = new Date(`${digestDate}T00:00:00.000Z`);
  if (
    Number.isNaN(start.getTime()) ||
    start.toISOString().slice(0, 10) !== digestDate // reject silently-rolled days like 2026-02-30
  ) {
    throw new Error("digestDate must be a real calendar day (YYYY-MM-DD)");
  }
  const end = new Date(start.getTime() + 86_400_000);
  return { start, end };
}

/** Yesterday's UTC date string (used as the default run target). */
export function yesterdayUtc(now: Date = new Date()): string {
  return new Date(now.getTime() - 86_400_000).toISOString().slice(0, 10);
}

/**
 * Compile one UTC day, all stores (grouped upstream by merchantOrgId).
 * Refund attribution mirrors dashboard/loader semantics: refunds are summed
 * per order id (ALL of the store's refunds), then deducted from that order's
 * gross — so a refund filed a day late lands on the sale's day.
 */
export async function compileDigest(digestDate: string): Promise<DigestReport> {
  const { start, end } = utcDayBounds(digestDate);
  const stores = await prisma.store.findMany({ orderBy: { id: "asc" } });

  const rows: DigestStoreRow[] = [];
  const totals = { orders: 0, units: 0, grossRevenue: 0, refundedAmount: 0, netRevenue: 0 };

  for (const store of stores) {
    const factRows = await prisma.orderFact.findMany({
      where: { storeId: store.id, placedAt: { gte: start, lt: end } },
      select: {
        shopifyOrderId: true,
        grossRevenue: true,
        units: true,
        currency: true,
        cancelled: true,
      },
    });
    const refundRows = await prisma.refundFact.findMany({
      where: { storeId: store.id },
      select: { shopifyOrderId: true, amount: true },
    });

    const facts = factRows.map<FactLike>((r) => ({
      shopifyOrderId: r.shopifyOrderId,
      placedAt: start.toISOString(),
      grossRevenue: r.grossRevenue,
      refundedAmount: 0,
      units: r.units,
      currency: r.currency,
      tags: [],
      cancelled: r.cancelled,
    }));
    const refunds = refundRows.map<RefundLike>((r) => ({
      shopifyOrderId: r.shopifyOrderId,
      refundId: "",
      amount: r.amount,
    }));
    const refundTotals = refundTotalsByOrder(refunds);

    let orders = 0;
    let units = 0;
    let gross = 0;
    let refunded = 0;
    let net = 0;
    let currency = "USD";
    for (const f of facts) {
      if (f.cancelled) continue;
      currency = f.currency || currency;
      const ref = refundTotals.get(f.shopifyOrderId) ?? 0;
      orders += 1;
      units += f.units;
      gross += f.grossRevenue;
      refunded += ref;
      net += Math.max(0, f.grossRevenue - ref);
    }
    const round = (n: number) => Math.round(n * 100) / 100;
    const row: DigestStoreRow = {
      storeId: store.id,
      shop: store.shop,
      displayName: store.displayName ?? store.shop.replace(/\.myshopify\.com$/, ""),
      orders,
      units,
      grossRevenue: round(gross),
      refundedAmount: round(refunded),
      netRevenue: round(net),
      currency,
      lastSyncedAt: store.lastSyncedAt?.toISOString() ?? null,
    };
    rows.push(row);
    totals.orders += orders;
    totals.units += units;
    totals.grossRevenue = round(totals.grossRevenue + row.grossRevenue);
    totals.refundedAmount = round(totals.refundedAmount + row.refundedAmount);
    totals.netRevenue = round(totals.netRevenue + row.netRevenue);
  }

  return {
    digestDate,
    windowStartIso: start.toISOString(),
    windowEndIso: end.toISOString(),
    storeRows: rows,
    totals,
  };
}

// ---------------------------------------------------------------------------
// render
// ---------------------------------------------------------------------------

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const money = (n: number) =>
  n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function digestSubject(report: DigestReport): string {
  const t = report.totals;
  return `MultiStore Metrics daily digest — ${report.digestDate}: ${t.orders} orders, ${money(t.netRevenue)} net`;
}

export function renderDigestHtml(report: DigestReport): string {
  const t = report.totals;
  const head =
    `<tr style="background:#1f2b3f;color:#fff;text-align:left;">` +
    ["Store", "Orders", "Units", "Gross", "Refunds", "Net"].map(
      (h) => `<th style="padding:8px 12px;font-weight:600;">${h}</th>`,
    ).join("") +
    `</tr>`;
  const body = report.storeRows
    .map((r, i) => {
      const bg = i % 2 ? "#f6f7f9" : "#ffffff";
      const cells = [
        `<strong>${esc(r.displayName)}</strong><br><span style="color:#6b7280;">${esc(r.shop)}</span>`,
        String(r.orders),
        String(r.units),
        `${r.currency} ${money(r.grossRevenue)}`,
        `- ${r.currency} ${money(r.refundedAmount)}`,
        `<strong>${r.currency} ${money(r.netRevenue)}</strong>`,
      ];
      return (
        `<tr style="background:${bg};">` +
        cells.map((c) => `<td style="padding:8px 12px;border-bottom:1px solid #e5e7eb;">${c}</td>`).join("") +
        `</tr>`
      );
    })
    .join("");
  const empty =
    report.storeRows.length === 0
      ? `<p style="color:#6b7280;">No stores connected yet — connect stores in the dashboard to populate this digest.</p>`
      : "";
  return `<!doctype html>
<html><body style="margin:0;background:#f3f4f6;font-family:-apple-system,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;">
<div style="max-width:640px;margin:24px auto;background:#fff;border-radius:8px;overflow:hidden;border:1px solid #e5e7eb;">
  <div style="padding:18px 24px;border-bottom:2px solid #2e74e9;">
    <div style="font-size:11px;letter-spacing:.08em;color:#2e74e9;text-transform:uppercase;font-weight:700;">MultiStore Metrics</div>
    <h1 style="margin:4px 0 2px;font-size:20px;color:#111827;">Daily digest — ${esc(report.digestDate)}</h1>
    <div style="font-size:13px;color:#6b7280;">Fleet totals (UTC day)</div>
  </div>
  <div style="padding:18px 24px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;font-size:13px;color:#111827;">
      <thead>${head}</thead><tbody>${body}</tbody>
      <tfoot>
        <tr style="font-weight:700;background:#eaf1fd;">
          <td style="padding:8px 12px;">All stores</td>
          <td style="padding:8px 12px;">${t.orders}</td>
          <td style="padding:8px 12px;">${t.units}</td>
          <td style="padding:8px 12px;">${money(t.grossRevenue)}</td>
          <td style="padding:8px 12px;">- ${money(t.refundedAmount)}</td>
          <td style="padding:8px 12px;">${money(t.netRevenue)}</td>
        </tr>
      </tfoot>
    </table>
    ${empty}
    <p style="margin-top:18px;font-size:11px;color:#9ca3af;">
      Window: ${esc(report.windowStartIso)} → ${esc(report.windowEndIso)} (UTC).
      Refunds are attributed to their order's day. Delivered by
      MultiStore Metrics · <a href="mailto:dochollidaymedia@gmail.com" style="color:#2e74e9;">support</a>
    </p>
  </div>
</div>
</body></html>`;
}

// ---------------------------------------------------------------------------
// transports
// ---------------------------------------------------------------------------

export type TransportName = "resend" | "mailgun" | "none";

export function pickTransport(): { name: TransportName; config: Record<string, string> } {
  if (process.env.RESEND_API_KEY) {
    return { name: "resend", config: { apiKey: process.env.RESEND_API_KEY } };
  }
  if (process.env.MAILGUN_API_KEY && process.env.MAILGUN_DOMAIN) {
    return {
      name: "mailgun",
      config: {
        apiKey: process.env.MAILGUN_API_KEY,
        domain: process.env.MAILGUN_DOMAIN,
        eu: process.env.MAILGUN_EU === "1" ? "1" : "",
      },
    };
  }
  return { name: "none", config: {} };
}

export function digestRecipients(): string {
  return process.env.MM_DIGEST_TO || "dochollidaymedia@gmail.com";
}

function digestFrom(): string {
  const explicit = process.env.MM_DIGEST_FROM;
  if (explicit) return explicit;
  const { name } = pickTransport();
  if (name === "mailgun" && process.env.MAILGUN_DOMAIN) {
    return `MultiStore Metrics <digest@${process.env.MAILGUN_DOMAIN}>`;
  }
  if (name === "resend") return "MultiStore Metrics <digest@updates.multistore-metrics.app>";
  return "MultiStore Metrics <digest@example.invalid>";
}

async function sendViaResend(
  cfg: { apiKey: string },
  msg: { from: string; to: string[]; subject: string; html: string },
): Promise<void> {
  const resp = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${cfg.apiKey}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(msg),
  });
  if (!resp.ok) {
    throw new Error(`resend HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  }
}

async function sendViaMailgun(
  cfg: { apiKey: string; domain: string; eu: string },
  msg: { from: string; to: string[]; subject: string; html: string },
): Promise<void> {
  const host = cfg.eu ? "api.eu.mailgun.net" : "api.mailgun.net";
  const body = new URLSearchParams({
    from: msg.from,
    to: msg.to.join(","),
    subject: msg.subject,
    html: msg.html,
  });
  const resp = await fetch(`https://${host}/v3/${cfg.domain}/messages`, {
    method: "POST",
    headers: {
      Authorization: `Basic ${Buffer.from(`api:${cfg.apiKey}`).toString("base64")}`,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body,
  });
  if (!resp.ok) {
    throw new Error(`mailgun HTTP ${resp.status}: ${(await resp.text()).slice(0, 200)}`);
  }
}

export interface DigestSendResult {
  status: "SENT" | "RENDER_ONLY" | "ALREADY_SENT" | "FAILED";
  transport: TransportName;
  recipients: string;
  error?: string;
}

/** Render → (maybe) send → persist the DigestRun audit row. */
export async function runDigest(
  report: DigestReport,
  opts: { dryRun?: boolean; force?: boolean } = {},
): Promise<DigestSendResult & { html: string; subject: string }> {
  const html = renderDigestHtml(report);
  const subject = digestSubject(report);
  const recipients = digestRecipients();
  const transport = pickTransport();

  const existing = await prisma.digestRun.findUnique({ where: { digestDate: report.digestDate } });
  if (existing?.status === "SENT" && !opts.force && !opts.dryRun) {
    return { status: "ALREADY_SENT", transport: (existing.transport as TransportName) ?? "none", recipients: existing.recipients, html, subject };
  }

  let result: DigestSendResult;
  try {
    if (opts.dryRun || transport.name === "none") {
      result = { status: "RENDER_ONLY", transport: transport.name, recipients };
    } else {
      const msg = {
        from: digestFrom(),
        to: recipients.split(",").map((s) => s.trim()).filter(Boolean),
        subject,
        html,
      };
      if (transport.name === "resend") await sendViaResend(transport.config as { apiKey: string }, msg);
      else await sendViaMailgun(transport.config as { apiKey: string; domain: string; eu: string }, msg);
      result = { status: "SENT", transport: transport.name, recipients };
    }
  } catch (err) {
    result = {
      status: "FAILED",
      transport: transport.name,
      recipients,
      error: err instanceof Error ? err.message.slice(0, 400) : String(err).slice(0, 400),
    };
  }

  await prisma.digestRun.upsert({
    where: { digestDate: report.digestDate },
    create: {
      digestDate: report.digestDate,
      status: result.status,
      transport: result.transport,
      recipients: result.recipients,
      storeCount: report.storeRows.length,
      subject,
      html,
      error: result.error ?? null,
    },
    update: {
      status: result.status,
      transport: result.transport,
      recipients: result.recipients,
      storeCount: report.storeRows.length,
      subject,
      html,
      error: result.error ?? null,
    },
  });

  return { ...result, html, subject };
}
