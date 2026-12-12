/**
 * Per-view persisted UI state (spec §BUILD-B job 2+3): date range + tag
 * include/exclude lists, one row per (shop, view) in ViewSetting.payload JSON.
 */
import prisma from "../db.server";

export interface ViewPayload {
  start: string; // ISO (inclusive)
  end: string; // ISO (exclusive)
  preset?: "today" | "7d" | "30d" | "custom";
  tagsInclude: string[];
  tagsExclude: string[];
}

export const DEFAULT_VIEW: ViewPayload = {
  start: new Date(Date.now() - 7 * 86400_000).toISOString().slice(0, 10) + "T00:00:00.000Z",
  end: new Date().toISOString(),
  preset: "7d",
  tagsInclude: [],
  tagsExclude: [],
};

export function sanitizeViewPayload(input: unknown): ViewPayload {
  const src = (input ?? {}) as Partial<ViewPayload>;
  const tags = (arr: unknown): string[] =>
    Array.isArray(arr)
      ? arr
          .map((t) => String(t).trim())
          .filter((t) => t.length > 0 && t.length <= 64)
          .slice(0, 25)
      : [];
  const iso = (v: unknown, fallback: string): string => {
    const d = new Date(String(v));
    return Number.isNaN(d.getTime()) ? fallback : d.toISOString();
  };
  return {
    start: iso(src.start, DEFAULT_VIEW.start),
    end: iso(src.end, DEFAULT_VIEW.end),
    preset: ["today", "7d", "30d", "custom"].includes(String(src.preset))
      ? (src.preset as ViewPayload["preset"])
      : "custom",
    tagsInclude: tags(src.tagsInclude),
    tagsExclude: tags(src.tagsExclude),
  };
}

export async function loadViewSetting(shop: string, view: string): Promise<ViewPayload> {
  const row = await prisma.viewSetting.findUnique({
    where: { shop_view: { shop, view } },
  });
  if (!row) return { ...DEFAULT_VIEW };
  try {
    return sanitizeViewPayload(JSON.parse(row.payload));
  } catch {
    return { ...DEFAULT_VIEW };
  }
}

export async function saveViewSetting(shop: string, view: string, payload: ViewPayload) {
  const safe = sanitizeViewPayload(payload);
  await prisma.viewSetting.upsert({
    where: { shop_view: { shop, view } },
    create: { shop, view, payload: JSON.stringify(safe) },
    update: { payload: JSON.stringify(safe) },
  });
  return safe;
}
