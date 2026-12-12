/**
 * M4 Scale: public sales-ticker widget (/widget/:storeId) backing logic.
 * Pure helpers are unit-tested in widget.test.ts; DB access is thin.
 */
import prisma from "../db.server";

export interface WidgetPublicData {
  storeId: number;
  displayName: string;
  shop: string;
  themeColor: string;
  shadedDark: string;
  stats: {
    last24h: WidgetNums;
    today: WidgetNums;
    last7d: WidgetNums;
  };
  lastSyncedAt: string | null;
}

export interface WidgetNums {
  orders: number;
  units: number;
  netRevenue: number;
  currency: string;
}

export const DEFAULT_THEME_COLOR = "#2e74e9";
export const HEX_RE = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})$/;

export function sanitizeThemeColor(v: unknown): string {
  const s = String(v ?? "").trim();
  return HEX_RE.test(s) ? s : DEFAULT_THEME_COLOR;
}

export function sanitizeDisplayName(v: unknown, fallback: string): string {
  const s = String(v ?? "").trim().slice(0, 64);
  return s.length > 0 ? s : fallback;
}

/** Simple darken of a #rrggbb color by factor (0..1). Falls back to input. */
export function shade(color: string, factor = 0.25): string {
  const norm = color.length === 4
    ? "#" + [...color.slice(1)].map((c) => c + c).join("")
    : color;
  const m = /^#([0-9a-fA-F]{6})$/.exec(norm);
  if (!m) return color;
  const int = parseInt(m[1], 16);
  const dim = (...parts: number[]) =>
    Math.max(0, Math.min(255, Math.round(parts[0] * (1 - factor))));
  const r = dim((int >> 16) & 255);
  const g = dim((int >> 8) & 255);
  const b = dim(int & 255);
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, "0")}`;
}

/** Percent-drop HTML escaping for names we inject into markup attributes. */
export function escAttr(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export async function loadWidgetSetting(storeId: number, fallbackName: string) {
  const row = await prisma.widgetSetting.findUnique({ where: { storeId } });
  return {
    displayName: sanitizeDisplayName(row?.displayName, fallbackName),
    themeColor: sanitizeThemeColor(row?.themeColor),
  };
}

export async function saveWidgetSetting(
  storeId: number,
  input: { displayName?: unknown; themeColor?: unknown },
  fallbackName: string,
) {
  const displayName = sanitizeDisplayName(input.displayName, fallbackName);
  const themeColor = sanitizeThemeColor(input.themeColor);
  await prisma.widgetSetting.upsert({
    where: { storeId },
    create: { storeId, displayName, themeColor },
    update: { displayName, themeColor },
  });
  return { displayName, themeColor };
}

const EMPTY: WidgetNums = { orders: 0, units: 0, netRevenue: 0, currency: "USD" };

async function numsIn(storeId: number, from: Date, to?: Date): Promise<WidgetNums> {
  const facts = await prisma.orderFact.findMany({
    where: {
      storeId,
      placedAt: to ? { gte: from, lt: to } : { gte: from },
      cancelled: false,
    },
    select: { grossRevenue: true, units: true, currency: true, shopifyOrderId: true },
  });
  if (facts.length === 0) return { ...EMPTY };
  const refundRows = await prisma.refundFact.findMany({
    where: { storeId },
    select: { shopifyOrderId: true, amount: true },
  });
  const refundTotals = new Map<string, number>();
  for (const r of refundRows) {
    refundTotals.set(r.shopifyOrderId, (refundTotals.get(r.shopifyOrderId) ?? 0) + r.amount);
  }
  let orders = 0;
  let units = 0;
  let net = 0;
  let currency = "USD";
  for (const f of facts) {
    orders += 1;
    units += f.units;
    net += Math.max(0, f.grossRevenue - (refundTotals.get(f.shopifyOrderId) ?? 0));
    if (f.currency) currency = f.currency;
  }
  return { orders, units, netRevenue: Math.round(net * 100) / 100, currency };
}

/** Assemble everything the public ticker needs; throws if store unknown. */
export async function buildWidgetData(storeId: number): Promise<WidgetPublicData | null> {
  const store = await prisma.store.findUnique({ where: { id: storeId } });
  if (!store) return null;
  const now = new Date();
  const todayStart = new Date(`${now.toISOString().slice(0, 10)}T00:00:00.000Z`);
  const weekAgo = new Date(todayStart.getTime() - 6 * 86_400_000);
  const dayAgo = new Date(now.getTime() - 86_400_000);

  const [last24h, today, last7d, setting] = await Promise.all([
    numsIn(storeId, dayAgo),
    numsIn(storeId, todayStart),
    numsIn(storeId, weekAgo),
    loadWidgetSetting(storeId, store.displayName ?? store.shop.replace(/\.myshopify\.com$/, "")),
  ]);

  return {
    storeId: store.id,
    shop: store.shop,
    displayName: setting.displayName,
    themeColor: setting.themeColor,
    shadedDark: shade(setting.themeColor, 0.28),
    stats: { last24h, today, last7d },
    lastSyncedAt: store.lastSyncedAt?.toISOString() ?? null,
  };
}
