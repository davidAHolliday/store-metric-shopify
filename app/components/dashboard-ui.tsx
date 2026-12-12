/**
 * Presentational components for the M2 dashboard.
 * All client-side state lives here; the route supplies data + callbacks.
 */
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import {
  Badge,
  Banner,
  Button,
  Card,
  DataTable,
  Divider,
  InlineStack,
  Popover,
  Select,
  Tag,
  Text,
  TextField,
} from "@shopify/polaris";
import { CalendarIcon } from "@shopify/polaris-icons";
import type { ViewPayload } from "../lib/settings.server";
import { formatInt, formatMoney, formatRelative } from "../lib/format";

export interface DailyRow {
  day: string;
  orders: number;
  units: number;
  netRevenue: number;
}

export interface StoreView {
  id: number;
  shop: string;
  summary: import("../lib/aggregation").Summary;
  daily: DailyRow[];
  lastSyncedAt: string | null;
  lastReconciledAt: string | null;
  driftFlag: boolean;
  driftDetail: string | null;
}

// ---------- headline metric cards -------------------------------------------

export function SummaryCards({
  summary,
  primaryCurrency,
}: {
  summary: import("../lib/aggregation").Summary;
  primaryCurrency: string;
}) {
  const others = Object.entries(summary.netRevenueByCurrency)
    .filter(([cur]) => cur !== primaryCurrency)
    .sort((a, b) => b[1] - a[1]);
  const othersGross = Object.entries(summary.grossRevenueByCurrency ?? {})
    .filter(([cur]) => cur !== primaryCurrency)
    .sort((a, b) => b[1] - a[1]);
  return (
    <InlineStack gap="400" blockAlign="stretch" wrap>
      <MiniStat
        label="Net revenue"
        value={formatMoney(summary.net_revenue, primaryCurrency)}
        hint={
          others.length > 0
            ? `plus ${others.map(([c, v]) => formatMoney(v, c)).join(", ")}` +
              ` — stores sell in their own currency, so totals are grouped by currency and never mixed or converted. ` +
              `${primaryCurrency} leads here because it holds the largest filtered total; the lead can shift when filters change.`
            : undefined
        }
        emphasis
      />
      <MiniStat
        label="Gross sales"
        value={formatMoney(summary.gross_revenue, primaryCurrency)}
        hint={
          othersGross.length > 0
            ? `plus ${othersGross.map(([c, v]) => formatMoney(v, c)).join(", ")}` +
              ` — grouped by sale currency, never mixed or converted`
            : undefined
        }
      />
      <MiniStat label="Orders" value={formatInt(summary.orders)} />
      <MiniStat label="Units" value={formatInt(summary.units)} />
    </InlineStack>
  );
}

function MiniStat({
  label,
  value,
  hint,
  emphasis,
}: {
  label: string;
  value: string;
  hint?: string;
  emphasis?: boolean;
}) {
  return (
    <div style={{ flex: "1 1 200px" }}>
      <Card padding="400">
        <Text as="p" variant="bodySm" tone="subdued">
          {label}
        </Text>
        <Text as="p" variant={emphasis ? "headingLg" : "headingMd"}>
          {value}
        </Text>
        {hint ? (
          <Text as="p" variant="bodySm" tone="subdued">
            {hint}
          </Text>
        ) : null}
      </Card>
    </div>
  );
}

// ---------- sync-health banners ---------------------------------------------

export function SyncStatus({
  store,
  onRecalc,
  recalculating,
}: {
  store: StoreView;
  onRecalc: (storeId: number) => void;
  recalculating: boolean;
}) {
  const staleness = freshness(store.lastSyncedAt);
  return (
    <InlineStack gap="300" align="center" wrap>
      <Badge tone={staleness.tone}>{`Last synced: ${formatRelative(store.lastSyncedAt)}`}</Badge>
      <Badge tone={store.driftFlag ? "warning" : "info"}>
        {`Reconciled: ${formatRelative(store.lastReconciledAt)}`}
      </Badge>
      <Button size="slim" loading={recalculating} onClick={() => onRecalc(store.id)}>
        Recalculate
      </Button>
    </InlineStack>
  );
}

function freshness(iso: string | null): { tone: "success" | "attention" | "critical" } {
  if (!iso) return { tone: "attention" };
  const age = Date.now() - new Date(iso).getTime();
  if (age < 10 * 60000) return { tone: "success" };
  if (age < 24 * 3600_000) return { tone: "attention" };
  return { tone: "critical" };
}

export function DriftNotice({ store }: { store: StoreView }) {
  if (!store.driftFlag) return null;
  return (
    <Banner tone="warning" title="Drift detected — and repaired">
      <p>
        Our stored aggregates disagreed with Shopify’s Orders API. They were corrected during the
        last reconciliation; numbers shown are the repaired values.
      </p>
    </Banner>
  );
}

export function EmptyRangeNotice() {
  return (
    <Banner tone="info" title="No orders in this view">
      <p>
        Nothing matches the selected date range and tag filters. Try widening the range or clearing
        tag filters — your counters resume exactly where they were (they never reset).
      </p>
    </Banner>
  );
}

// ---------- date range + tag filter controls ---------------------------------

const PRESETS = [
  { label: "Last 7 days", value: "7d" },
  { label: "Last 30 days", value: "30d" },
  { label: "Today", value: "today" },
  { label: "Custom range", value: "custom" },
];

export function ViewControls({
  initial,
  saving,
  onSave,
}: {
  initial: ViewPayload;
  saving: boolean;
  onSave: (payload: ViewPayload) => void;
}) {
  const [preset, setPreset] = useState<ViewPayload["preset"]>(initial.preset ?? "7d");
  const [pickerOpen, setPickerOpen] = useState(false);
  const [start, setStart] = useState<Date>(safeDate(initial.start));
  const [end, setEnd] = useState<Date>(safeDate(initial.end));
  const [month, setMonth] = useState<Date>(safeDate(initial.start));
  const [includeTags, setIncludeTags] = useState<string[]>(initial.tagsInclude);
  const [excludeTags, setExcludeTags] = useState<string[]>(initial.tagsExclude);

  // Auto-apply: tag edits persist + refetch on change (debounced) so Recalculate
  // and visible numbers always honor the visible chips (UX lesson 2026-12-12).
  const hydrated = useRef(false);
  useEffect(() => {
    if (hydrated.current) {
      const t = setTimeout(() => onSave(computePayload()), 450);
      return () => clearTimeout(t);
    }
  }, [includeTags, excludeTags]);
  useEffect(() => {
    hydrated.current = true;
  }, []);

  const rangeLabel = useMemo(() => {
    if (preset === "today") return "Today";
    if (preset === "7d") return "Last 7 days";
    if (preset === "30d") return "Last 30 days";
    return `${fmtDay(start)} → ${fmtDay(end)}`;
  }, [preset, start, end]);

  function computePayload(): ViewPayload {
    const now = new Date();
    if (preset === "today") {
      const s = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
      return {
        start: s.toISOString(),
        end: new Date(s.getTime() + 86400_000).toISOString(),
        preset,
        tagsInclude: includeTags,
        tagsExclude: excludeTags,
      };
    }
    if (preset === "7d" || preset === "30d") {
      const days = preset === "7d" ? 7 : 30;
      const s = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()) - (days - 1) * 86400_000);
      return {
        start: s.toISOString(),
        end: new Date(s.getTime() + days * 86400_000).toISOString(),
        preset,
        tagsInclude: includeTags,
        tagsExclude: excludeTags,
      };
    }
    const s = new Date(start);
    s.setHours(0, 0, 0, 0);
    const e = new Date(end);
    e.setHours(23, 59, 59, 999);
    return {
      start: s.toISOString(),
      end: e.toISOString(),
      preset: "custom",
      tagsInclude: includeTags,
      tagsExclude: excludeTags,
    };
  }

  return (
    <Card>
      <BlockStackish gap="400">
        <InlineStack gap="300" align="space-between" blockAlign="center" wrap>
          <InlineStack gap="300" wrap>
            <Select
              label="Date range"
              labelInline
              options={PRESETS}
              value={preset ?? "custom"}
              onChange={(v) => setPreset(v as ViewPayload["preset"])}
            />
            {preset === "custom" ? (
              <>
                <Popover
                  active={pickerOpen}
                  activator={
                    <Button icon={CalendarIcon} onClick={() => setPickerOpen(!pickerOpen)}>
                      {rangeLabel}
                    </Button>
                  }
                  onClose={() => setPickerOpen(false)}
                >
                  <div style={{ padding: "12px", display: "flex", gap: "16px" }}>
                    <DatePickerPair
                      label="From"
                      selected={start}
                      month={month}
                      onMonthChange={(ms) => setMonth(new Date(ms))}
                      onSelect={(d) => {
                        setStart(d);
                        if (d.getTime() > end.getTime()) setEnd(d);
                      }}
                    />
                    <DatePickerPair
                      label="To"
                      selected={end}
                      month={month}
                      onMonthChange={(ms) => setMonth(new Date(ms))}
                      onSelect={(d) => {
                        setEnd(d);
                        if (d.getTime() < start.getTime()) setStart(d);
                      }}
                    />
                  </div>
                </Popover>
              </>
            ) : null}
          </InlineStack>
          <Button variant="primary" loading={saving} onClick={() => onSave(computePayload())}>
            Apply
          </Button>
        </InlineStack>
        <Divider />
        <InlineStack gap="400" wrap align="start">
          <TagEditor
            label="Include orders with tag"
            tags={includeTags}
            onChange={setIncludeTags}
            placeholder="e.g. wholesale"
            doneLabel="include"
          />
          <TagEditor
            label="Exclude orders with tag"
            tags={excludeTags}
            onChange={setExcludeTags}
            placeholder="e.g. sample, test"
            doneLabel="exclude"
          />
        </InlineStack>
        <Text as="p" variant="bodySm" tone="subdued">
          Range and tag filters are saved per view automatically and restored next visit. Your
          counters never reset when filters change — totals are recalculated from full history.
        </Text>
      </BlockStackish>
    </Card>
  );
}

function DatePickerPair({
  label,
  selected,
  month,
  onMonthChange,
  onSelect,
}: {
  label: string;
  selected: Date;
  month: Date;
  onMonthChange: (epochMs: number) => void;
  onSelect: (d: Date) => void;
}) {
  return (
    <div>
      <Text as="p" variant="bodySm" tone="subdued">
        {label}
      </Text>
      <PolarisDatePicker
        month={month.getUTCMonth()}
        year={month.getUTCFullYear()}
        onChange={(o: { start?: Date; end?: Date }) => {
          if (o.start) onSelect(o.start);
        }}
        onMonthChange={(m: number, y: number) => onMonthChange(Date.UTC(y, m, 1))}
        selected={{ start: selected, end: selected }}
        allowRange={false}
      />
    </div>
  );
}

import { DatePicker as PolarisDatePicker } from "@shopify/polaris";

function fmtDay(d: Date): string {
  return d.toISOString().slice(0, 10);
}

function safeDate(iso: string): Date {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? new Date() : d;
}

// Minimal stand-in so JSX nesting stays tidy without importing BlockStack twice.
function BlockStackish({ children, gap }: { children: React.ReactNode; gap: string }) {
  return <div style={{ display: "flex", flexDirection: "column", gap: gapPx(gap) }}>{children}</div>;
}
function gapPx(gap: string): string {
  const n = parseInt(gap.replace(/\D/g, ""), 10);
  return `${(isNaN(n) ? 4 : n) / 4}px`;
}

// ---------- tag editor --------------------------------------------------------

export function TagEditor({
  label,
  tags,
  onChange,
  placeholder,
  doneLabel,
}: {
  label: string;
  tags: string[];
  onChange: (tags: string[]) => void;
  placeholder: string;
  doneLabel: string;
}) {
  const [draft, setDraft] = useState("");
  function add(tagRaw: string) {
    const tag = tagRaw.trim().toLowerCase();
    if (!tag || tags.includes(tag)) return;
    onChange([...tags, tag]);
    setDraft("");
  }
  return (
    <div style={{ minWidth: 260 }} onKeyDown={(e: KeyboardEvent<HTMLDivElement>) => {
      if (e.key === "Enter") {
        e.preventDefault();
        add(draft);
      }
    }}>
      <TextField
        label={label}
        value={draft}
        placeholder={`${placeholder} (Enter to add)`}
        onChange={setDraft}
        connectedRight={
          <Button onClick={() => add(draft)} disabled={!draft.trim()}>
            Add
          </Button>
        }
        autoComplete="off"
      />
      {tags.length > 0 ? (
        <InlineStack gap="200" wrap>
          {tags.map((t) => (
            <Tag key={t} onRemove={() => onChange(tags.filter((x) => x !== t))}>
              {`${t} · ${doneLabel}`}
            </Tag>
          ))}
        </InlineStack>
      ) : null}
    </div>
  );
}

// ---------- per-store drilldown -----------------------------------------------

export function DailyTable({ rows, currency }: { rows: DailyRow[]; currency: string }) {
  if (rows.length === 0) {
    return (
      <Text as="p" variant="bodySm" tone="subdued">
        No daily data in this range for this store yet.
      </Text>
    );
  }
  return (
    <DataTable
      columnContentTypes={["text", "numeric", "numeric", "numeric"]}
      headings={["Day (UTC)", "Orders", "Units", "Net revenue"]}
      rows={[...rows]
        .reverse()
        .slice(0, 31)
        .map((r) => [r.day, formatInt(r.orders), formatInt(r.units), formatMoney(r.netRevenue, currency)])}
    />
  );
}

// ---------- CSV download buttons (fetch→blob; avoids document-level auth bounce) ----------
export function CsvDownloadButtons({ shop }: { shop: string }) {
  const [busy, setBusy] = useState<string | null>(null);
  async function download(dataset: "orders" | "aggregates") {
    setBusy(dataset);
    try {
      const url = `/app/export/${dataset}?shop=${encodeURIComponent(shop)}`;
      const res = await fetch(url, { headers: { Accept: "text/csv" } });
      if (!res.ok || (res.headers.get("content-type") ?? "").includes("text/html")) {
        // gate bounce (billing upsell page) → navigate there so merchant sees why
        window.location.href = "/app/billing?upsell=csv";
        return;
      }
      const blob = await res.blob();
      const cd = res.headers.get("Content-Disposition") ?? "";
      const m = /filename="([^"]+)"/.exec(cd);
      const a = document.createElement("a");
      a.href = URL.createObjectURL(blob);
      a.download = m ? m[1] : `multistore-${dataset}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(a.href);
    } finally {
      setBusy(null);
    }
  }
  return (
    <InlineStack gap="200" wrap>
      <Button
        loading={busy === "orders"}
        onClick={() => download("orders")}
      >
        Download orders CSV
      </Button>
      <Button
        loading={busy === "aggregates"}
        onClick={() => download("aggregates")}
      >
        Download daily aggregates CSV
      </Button>
    </InlineStack>
  );
}

// ---------- Widget live preview (M4.9 — React replica of public /widget/:id) --
export interface WidgetPublicSnapshot {
  displayName: string;
  themeColor: string;
  shadedDark?: string;
  stats: {
    last24h: { netRevenue: number; orders: number; units: number };
    today: { netRevenue: number; orders: number; units: number };
    last7d: { netRevenue: number; orders: number; units: number };
  };
  lastSyncedAt: string | null;
}

export function WidgetPreview({
  storeId,
  displayName,
  themeColor,
  shop,
}: {
  storeId: number;
  displayName: string;
  themeColor: string;
  shop: string;
}) {
  const [snap, setSnap] = useState<WidgetPublicSnapshot | null>(null);
  const [loadError, setLoadError] = useState(false);

  useEffect(() => {
    let alive = true;
    setLoadError(false);
    fetch(`/app/widget/data/${storeId}?shop=${encodeURIComponent(shop)}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: WidgetPublicSnapshot) => {
        if (alive) setSnap(j);
      })
      .catch(() => {
        if (alive) setLoadError(true);
      });
    return () => {
      alive = false;
    };
  }, [storeId]);

  // Unsaved theme edits tint the preview immediately (saved numbers, live chrome).
  const shade = (hex: string, pct: number) => {
    const n = parseInt(hex.slice(1), 16);
    const f = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
    const r = f((n >> 16) + 255 * pct);
    const g = f(((n >> 8) & 255) + 255 * pct * 0.8);
    const b = f((n & 255) + 255 * pct * 0.6);
    return `rgb(${r},${g},${b})`;
  };

  const num = (n: { netRevenue: number; orders: number; units: number }, kind: "rev" | "o" | "u") =>
    kind === "rev" ? `$${(n.netRevenue ?? 0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}` : String(kind==="o"?n.orders??0:n.units??0);

  if (loadError) {
    return <Text as="p" variant="bodySm" tone="critical">Preview data unavailable — reopen this page to retry.</Text>;
  }
  if (!snap) {
    return <Text as="p" variant="bodySm" tone="subdued">Loading preview…</Text>;
  }
  return (
    <div
      style={{
        maxWidth: 460, minHeight: 300, borderRadius: 12,
        background: `linear-gradient(135deg, ${themeColor} 0%, ${shade(themeColor, -0.35)} 100%)`,
        color: "#fff", padding: "20px 22px", fontFamily: "inherit",
        boxShadow: "0 8px 24px rgba(0,0,0,0.25)",
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: 10 }}>
        Live sales <span style={{ opacity: 0.85, fontWeight: 400 }}>{displayName || snap.displayName}</span>
      </div>
      <div style={{ fontSize: 34, fontWeight: 700, letterSpacing: 0.5 }}>
        {num(snap.stats.today, "rev")}
      </div>
      <div style={{ opacity: 0.85, marginBottom: 12, fontSize: 13 }}>net revenue · today (UTC)</div>
      <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
        {[
          ["orders today", snap.stats.today.orders],
          ["units today", snap.stats.today.units],
          ["orders · 7 days", snap.stats.last7d.orders],
          ["net · 7 days", `$${(snap.stats.last7d.netRevenue ?? 0).toLocaleString("en-US",{minimumFractionDigits:2,maximumFractionDigits:2})}`],
        ].map(([k, v]) => (
          <div key={String(k)} style={{ flex: "1 1 40%", background: "rgba(255,255,255,0.14)", borderRadius: 10, padding: "10px 12px" }}>
            <div style={{ fontSize: 20, fontWeight: 700 }}>{String(v)}</div>
            <div style={{ fontSize: 12, opacity: 0.85 }}>{String(k)}</div>
          </div>
        ))}
      </div>
      <div style={{ marginTop: 14, fontSize: 12, opacity: 0.8 }}>
        ● synced live from Shopify — snapshot mirrors the public embed
      </div>
    </div>
  );
}
