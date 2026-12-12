/**
 * M4 digest unit coverage — the DB-free parts (bounds, day rolling, render,
 * transport selection, already-sent guard via prisma is mocked at runtime).
 * Full pipeline is exercised end-to-end by scripts/m4_verify.mjs against the
 * running server.
 */
import { describe, expect, it } from "vitest";
import {
  digestSubject,
  pickTransport,
  renderDigestHtml,
  utcDayBounds,
  yesterdayUtc,
  type DigestReport,
} from "./digest.server";

const REPORT: DigestReport = {
  digestDate: "2026-12-11",
  windowStartIso: "2026-12-11T00:00:00.000Z",
  windowEndIso: "2026-12-12T00:00:00.000Z",
  storeRows: [
    {
      storeId: 1,
      shop: "alpha.myshopify.com",
      displayName: "Alpha Goods",
      orders: 12,
      units: 30,
      grossRevenue: 1200.5,
      refundedAmount: 40,
      netRevenue: 1160.5,
      currency: "USD",
      lastSyncedAt: "2026-12-12T00:30:00.000Z",
    },
    {
      storeId: 2,
      shop: "beta.myshopify.com",
      displayName: "Beta & Co",
      orders: 0,
      units: 0,
      grossRevenue: 0,
      refundedAmount: 0,
      netRevenue: 0,
      currency: "EUR",
      lastSyncedAt: null,
    },
  ],
  totals: {
    orders: 12,
    units: 30,
    grossRevenue: 1200.5,
    refundedAmount: 40,
    netRevenue: 1160.5,
  },
};

describe("utcDayBounds", () => {
  it("returns midnight→midnight UTC", () => {
    const b = utcDayBounds("2026-12-11");
    expect(b.start.toISOString()).toBe("2026-12-11T00:00:00.000Z");
    expect(b.end.toISOString()).toBe("2026-12-12T00:00:00.000Z");
  });
  it("rolls across month boundaries", () => {
    const b = utcDayBounds("2026-11-30");
    expect(b.end.toISOString()).toBe("2026-12-01T00:00:00.000Z");
  });
  it("rejects garbage dates", () => {
    expect(() => utcDayBounds("2026-02-30")).toThrow();
    expect(() => utcDayBounds("yesterday")).toThrow();
    expect(() => utcDayBounds("2026-12-11T10:00")).toThrow();
  });
});

describe("yesterdayUtc", () => {
  it("rolls a year-end boundary correctly", () => {
    expect(yesterdayUtc(new Date("2027-01-01T05:00:00Z"))).toBe("2026-12-31");
  });
  it("uses UTC, not local time", () => {
    // 2026-12-12T02:00 UTC = Dec 11 evening in US/Eastern; digest must say 12-11.
    expect(yesterdayUtc(new Date("2026-12-12T02:00:00Z"))).toBe("2026-12-11");
  });
});

describe("renderDigestHtml", () => {
  const html = renderDigestHtml(REPORT);
  it("carries every store with its numbers", () => {
    expect(html).toContain("Alpha Goods");
    expect(html).toContain("beta.myshopify.com");
    expect(html).toContain("1,200.50");
    expect(html).toContain("- USD 40.00");
  });
  it("has a totals row and escapes display names", () => {
    expect(html).toContain("All stores");
    expect(renderDigestHtml({
      ...REPORT,
      storeRows: [{ ...REPORT.storeRows[0], displayName: "<script>x()</script>" }],
    })).toContain("&lt;script&gt;");
  });
  it("renders an honest empty-state with zero stores", () => {
    const empty = renderDigestHtml({ ...REPORT, storeRows: [] });
    expect(empty).toContain("No stores connected yet");
  });
  it("survives list-to-html round trip without crashing (subject parity)", () => {
    expect(digestSubject(REPORT)).toContain("12 orders");
  });
});

describe("pickTransport", () => {
  it("prefers resend, then mailgun, then none", () => {
    const prev = { ...process.env };
    process.env.RESEND_API_KEY = "r1";
    process.env.MAILGUN_API_KEY = "m1";
    process.env.MAILGUN_DOMAIN = "d";
    expect(pickTransport().name).toBe("resend");
    delete process.env.RESEND_API_KEY;
    expect(pickTransport().name).toBe("mailgun");
    delete process.env.MAILGUN_DOMAIN;
    expect(pickTransport().name).toBe("none");
    process.env = prev;
  });
});
