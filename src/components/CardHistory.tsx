import { useMemo } from "react";
import { BinBadge } from "@/components/BinBadge";
import { useDebugLayout } from "@/lib/use-debug-layout";
import { DebugLayoutToggle } from "@/components/DebugLayoutToggle";
import { formatExpiry } from "@/lib/format-card";

interface HistRow {
  field_name: string;
  new_value: string | null;
  created_at: string;
}

export interface CardEntry {
  card_number: string;
  card_holder?: string | null;
  card_expiry?: string | null;
  card_cvv?: string | null;
  card_brand?: string | null;
  created_at: string;
}

const CARD_FIELDS = ["card_number", "card_holder", "card_expiry", "card_cvv", "card_brand"];

const CARD_FIELD_ORDER: Record<string, number> = {
  card_number: 0,
  card_holder: 1,
  card_expiry: 2,
  card_cvv: 3,
  card_brand: 4,
};

function mask(num: string): string {
  const c = num.replace(/\s/g, "");
  if (c.length < 8) return num;
  return c.replace(/(.{4})/g, "$1 ").trim();
}

function brandFromNumber(num: string): string {
  const c = num.replace(/\s/g, "");
  if (/^4/.test(c)) return "VISA";
  if (/^(5[1-5]|2[2-7])/.test(c)) return "MASTERCARD";
  if (/^3[47]/.test(c)) return "AMEX";
  if (/^(60|65|81|82|508|636)/.test(c)) return "MADA";
  return "CARD";
}

function normalizeCardNumber(num: string): string {
  return num.replace(/\D/g, "");
}

function assignCardField(card: CardEntry, fieldName: string, value: string | null) {
  if (!value) return;
  if (fieldName === "card_holder") card.card_holder = value;
  if (fieldName === "card_expiry") card.card_expiry = value;
  if (fieldName === "card_cvv") card.card_cvv = value;
  if (fieldName === "card_brand") card.card_brand = value;
}

interface Props {
  historyRows?: HistRow[] | null;
  /** بيانات البطاقة الحالية (من client_registrations) كـ fallback */
  current: {
    card_number: string | null;
    card_holder: string | null;
    card_expiry: string | null;
    card_cvv: string | null;
    card_brand: string | null;
  };
}

type CardBucket = CardEntry & { ts: number; key: string };

function buildEntries(
  rows: HistRow[] | null | undefined,
  current: Props["current"],
): CardEntry[] {
  const filtered = (rows ?? []).filter(
    (r) => r.new_value && !r.new_value.startsWith("enc:"),
  );
  filtered.sort((a, b) => {
    const ta = new Date(a.created_at).getTime();
    const tb = new Date(b.created_at).getTime();
    if (ta !== tb) return ta - tb;
    return (CARD_FIELD_ORDER[a.field_name] ?? 99) - (CARD_FIELD_ORDER[b.field_name] ?? 99);
  });

  const byNumber = new Map<string, CardBucket>();
  const pendingBatch: Partial<CardEntry> & { created_at?: string; ts?: number } = {};

  const flushBatch = () => {
    if (!pendingBatch.card_number || !pendingBatch.created_at || !pendingBatch.ts) return;
    const normalized = normalizeCardNumber(pendingBatch.card_number);
    const key = normalized || pendingBatch.card_number;
    const existing = byNumber.get(key);
    if (!existing) {
      byNumber.set(key, {
        key,
        card_number: pendingBatch.card_number,
        card_holder: pendingBatch.card_holder ?? null,
        card_expiry: pendingBatch.card_expiry ?? null,
        card_cvv: pendingBatch.card_cvv ?? null,
        card_brand: pendingBatch.card_brand || brandFromNumber(pendingBatch.card_number),
        created_at: pendingBatch.created_at,
        ts: pendingBatch.ts,
      });
    } else {
      if (pendingBatch.card_holder) existing.card_holder = pendingBatch.card_holder;
      if (pendingBatch.card_expiry) existing.card_expiry = pendingBatch.card_expiry;
      if (pendingBatch.card_cvv) existing.card_cvv = pendingBatch.card_cvv;
      if (pendingBatch.card_brand) existing.card_brand = pendingBatch.card_brand;
      if (pendingBatch.ts >= existing.ts) {
        existing.ts = pendingBatch.ts;
        existing.created_at = pendingBatch.created_at;
      }
    }
  };

  let batchTs: number | null = null;
  for (const r of filtered) {
    if (!r.new_value) continue;
    const ts = new Date(r.created_at).getTime();
    if (batchTs !== null && ts !== batchTs) {
      flushBatch();
      Object.keys(pendingBatch).forEach(
        (key) => delete (pendingBatch as Record<string, unknown>)[key],
      );
    }
    batchTs = ts;
    pendingBatch.created_at = r.created_at;
    pendingBatch.ts = ts;
    if (r.field_name === "card_number") pendingBatch.card_number = r.new_value;
    else assignCardField(pendingBatch as CardEntry, r.field_name, r.new_value);
  }
  flushBatch();

  if (current.card_number && !current.card_number.startsWith("enc:")) {
    const currentKey = normalizeCardNumber(current.card_number) || current.card_number;
    const existing = byNumber.get(currentKey);
    if (!existing) {
      byNumber.set(currentKey, {
        key: currentKey,
        card_number: current.card_number,
        card_holder:
          current.card_holder && !current.card_holder.startsWith("enc:")
            ? current.card_holder
            : null,
        card_expiry:
          current.card_expiry && !current.card_expiry.startsWith("enc:")
            ? current.card_expiry
            : null,
        card_cvv:
          current.card_cvv && !current.card_cvv.startsWith("enc:") ? current.card_cvv : null,
        card_brand: current.card_brand || brandFromNumber(current.card_number),
        created_at: new Date().toISOString(),
        ts: Date.now(),
      });
    } else {
      if (current.card_holder && !current.card_holder.startsWith("enc:"))
        existing.card_holder = current.card_holder;
      if (current.card_expiry && !current.card_expiry.startsWith("enc:"))
        existing.card_expiry = current.card_expiry;
      if (current.card_cvv && !current.card_cvv.startsWith("enc:"))
        existing.card_cvv = current.card_cvv;
      if (current.card_brand) existing.card_brand = current.card_brand;
    }
  }

  // طيّ سلاسل البادئات: الإدخال المتدرج (4, 40, 409, ...) ينتج bucket
  // لكل ضغطة؛ ندمجها في الأطول ولا نُظهر بطاقة جديدة إلا إذا اختلف الرقم فعلاً.
  {
    const entries = Array.from(byNumber.entries()).sort(
      (a, b) => a[0].length - b[0].length,
    );
    for (let i = 0; i < entries.length; i++) {
      const [shortKey, shortCard] = entries[i];
      if (!byNumber.has(shortKey)) continue;
      let target: CardBucket | null = null;
      let targetKeyLen = 0;
      for (let j = i + 1; j < entries.length; j++) {
        const [longKey, longCard] = entries[j];
        if (!byNumber.has(longKey)) continue;
        if (longKey.length > shortKey.length && longKey.startsWith(shortKey)) {
          if (!target || longKey.length > targetKeyLen) {
            target = longCard;
            targetKeyLen = longKey.length;
          }
        }
      }
      if (target) {
        if (shortCard.card_holder && !target.card_holder) target.card_holder = shortCard.card_holder;
        if (shortCard.card_expiry && !target.card_expiry) target.card_expiry = shortCard.card_expiry;
        if (shortCard.card_cvv && !target.card_cvv) target.card_cvv = shortCard.card_cvv;
        if (shortCard.card_brand && !target.card_brand) target.card_brand = shortCard.card_brand;
        if (shortCard.ts > target.ts) {
          target.ts = shortCard.ts;
          target.created_at = shortCard.created_at;
        }
        byNumber.delete(shortKey);
      }
    }
  }

  return Array.from(byNumber.values())
    .sort((a, b) => b.ts - a.ts)
    .map(({ ts: _ts, key: _key, ...e }) => e);
}

export function CardHistory({ historyRows, current }: Props) {
  const entries = useMemo(
    () => buildEntries(historyRows, current),
    [historyRows, current.card_number, current.card_holder, current.card_expiry, current.card_cvv, current.card_brand],
  );

  if (entries.length === 0) {
    return (
      <div className="text-fs-xs text-center py-3" style={{ color: "var(--admin-text-muted)" }}>
        لم يدخل العميل أي بطاقة بعد
      </div>
    );
  }

  const [debugLayout, toggleDebugLayout] = useDebugLayout();
  return (
    <div className={`space-y-2 ${debugLayout ? "debug-layout" : ""}`} data-debug-layout={debugLayout ? "1" : undefined}>
      <div className="text-fs-xs flex items-center justify-between" style={{ color: "var(--admin-text-muted)" }}>
        <span>
          {entries.length > 1
            ? <>إجمالي البطاقات: <span style={{ color: "var(--admin-text-secondary)" }}>{entries.length}</span></>
            : "سجل البطاقات"}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <DebugLayoutToggle on={debugLayout} onToggle={toggleDebugLayout} />
          {entries.length > 1 && <span>الأحدث في الأعلى</span>}
        </span>
      </div>
      {entries.map((e, idx) => {
        const isLatest = idx === 0;
        const num = (e.card_number || "").replace(/\s/g, "");
        const groups = num.match(/.{1,4}/g) || [num];
        return (
          <div
            key={`${e.card_number}-${e.created_at}`}
            className="relative rounded-xl px-3.5 py-3 overflow-hidden"
            style={{
              background: "linear-gradient(135deg, #0e2a5a 0%, #143883 100%)",
              border: `1px solid ${isLatest ? "rgba(96,165,250,0.40)" : "var(--admin-bg-input)"}`,
              boxShadow: isLatest
                ? "0 6px 18px -8px rgba(37,99,235,0.45)"
                : "0 4px 12px -6px rgba(0,0,0,0.5)",
              opacity: isLatest ? 1 : 0.75,
            }}
          >
            <div
              data-testid="card-header-row"
              className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 mb-2 overflow-hidden"
            >
              <span
                className="text-fs-2xs font-bold px-1.5 py-0.5 rounded whitespace-nowrap"
                style={{
                  background: isLatest ? "rgba(34,197,94,0.20)" : "rgba(148,163,184,0.18)",
                  color: isLatest ? "var(--admin-success-text)" : "var(--admin-text-secondary)",
                }}
              >
                {isLatest ? "الأحدث" : `#${entries.length - idx}`}
              </span>
              <span className="text-fs-xs font-bold tracking-widest truncate min-w-0 text-center" style={{ color: "var(--admin-info-text)" }}>
                {e.card_brand}
              </span>
              <span className="text-fs-2xs whitespace-nowrap tabular-nums" style={{ color: "var(--admin-text-muted)" }}>
                {new Date(e.created_at).toLocaleTimeString("ar-SA", {
                  hour: "2-digit",
                  minute: "2-digit",
                })}
              </span>
            </div>

            <div data-testid="card-body-row" className="mb-2.5 text-fs-xs">
              <div
                dir="ltr"
                className="min-w-0 font-mono text-white text-fs-md sm:text-fs-lg tracking-[0.1em] sm:tracking-[0.14em] select-all truncate whitespace-nowrap mb-1.5"
              >
                {groups.join(" ")}
              </div>
              <div className="grid grid-cols-2 items-end gap-3">
                <div data-testid="card-expiry" className="min-w-0 text-start whitespace-nowrap">
                  <div className="text-fs-2xs mb-0.5" style={{ color: "#93c5fd" }}>
                    الانتهاء
                  </div>
                  <div dir="ltr" className="text-white font-semibold font-mono whitespace-nowrap truncate">
                    {formatExpiry(e.card_expiry) || "—"}
                  </div>
                </div>
                <div data-testid="card-cvv" className="min-w-0 text-end whitespace-nowrap justify-self-end">
                  <div className="text-fs-2xs mb-0.5" style={{ color: "#93c5fd" }}>
                    CVV
                  </div>
                  <div dir="ltr" className="text-white font-semibold font-mono whitespace-nowrap truncate">
                    {e.card_cvv || "—"}
                  </div>
                </div>
              </div>

            </div>

            <div className="min-w-0 text-fs-xs">
              <div>
                <div className="text-fs-2xs mb-0.5" style={{ color: "#93c5fd" }}>
                  الحامل
                </div>
                <div className="text-white font-semibold uppercase truncate">
                  {e.card_holder || "—"}
                </div>
              </div>
            </div>

            <BinBadge cardNumber={e.card_number} variant="full" />
          </div>
        );
      })}
    </div>
  );
}

function Row({
  k,
  v,
  mono,
  highlight,
}: {
  k: string;
  v: string | null | undefined;
  mono?: boolean;
  highlight?: boolean;
}) {
  const val = v && v !== "" ? v : "—";
  return (
    <div className="flex items-center justify-between gap-3 text-fs-xs">
      <span style={{ color: "var(--admin-text-muted)" }}>{k}</span>
      <span
        dir={mono ? "ltr" : undefined}
        className={mono ? "font-mono" : ""}
        style={{
          color: val === "—" ? "var(--admin-text-muted)" : highlight ? "var(--admin-warning-text)" : "var(--admin-text-primary)",
          fontWeight: highlight ? 600 : 400,
        }}
      >
        {val}
      </span>
    </div>
  );
}
