/** M4 widget whitelabel — pure-helper coverage (DB layers covered by E2E). */
import { describe, expect, it } from "vitest";
import {
  DEFAULT_THEME_COLOR,
  HEX_RE,
  sanitizeDisplayName,
  sanitizeThemeColor,
  shade,
} from "./widget.server";

describe("sanitizeThemeColor", () => {
  it("accepts 3/6/8-digit hex and trims", () => {
    expect(sanitizeThemeColor(" #0f8 ")).toBe("#0f8");
    expect(sanitizeThemeColor("#AA12FE")).toBe("#AA12FE");
    expect(sanitizeThemeColor("#11223344")).toBe("#11223344");
  });
  it("falls back to brand default on junk / injection", () => {
    expect(sanitizeThemeColor("javascript:alert(1)")).toBe(DEFAULT_THEME_COLOR);
    expect(sanitizeThemeColor("#; drop table")).toBe(DEFAULT_THEME_COLOR);
    expect(sanitizeThemeColor(undefined)).toBe(DEFAULT_THEME_COLOR);
    expect(sanitizeThemeColor("")).toBe(DEFAULT_THEME_COLOR);
  });
  it("rejects malformed lengths", () => {
    expect(HEX_RE.test("#12")).toBe(false);
    expect(HEX_RE.test("#12345")).toBe(false);
    expect(HEX_RE.test("#1234567")).toBe(false);
  });
});

describe("sanitizeDisplayName", () => {
  it("clamps to 64 chars and trims", () => {
    expect(sanitizeDisplayName("  Spiffy Goods  ", "fallback")).toBe("Spiffy Goods");
    expect(sanitizeDisplayName("x".repeat(80), "fb")).toHaveLength(64);
  });
  it("keeps quotes/apostrophes (escaped at render, not stripped)", () => {
    expect(sanitizeDisplayName('Ben\'s <Best> & "Co"', "fb")).toBe('Ben\'s <Best> & "Co"');
  });
  it("empty falls back to the store nickname", () => {
    expect(sanitizeDisplayName("", "nickname")).toBe("nickname");
    expect(sanitizeDisplayName(null, "nickname")).toBe("nickname");
  });
});

describe("shade", () => {
  it("darkens 6-digit colors deterministically", () => {
    expect(shade("#2e74e9", 0.28)).toMatch(/^#[0-9a-f]{6}$/);
    expect(parseInt(shade("#2e74e9", 0.5).slice(1, 3), 16)).toBeLessThan(0x2e);
  });
  it("handles 3-digit shorthand", () => {
    expect(shade("#abc", 0)).toBe("#aabbcc");
  });
  it("returns input for garbage rather than throwing", () => {
    expect(shade("junk", 0.5)).toBe("junk");
  });
});
