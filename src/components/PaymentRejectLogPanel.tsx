import { useEffect, useState } from "react";
import { PAYMENT_REJECT_LOG_EVENT, type PaymentRejectLogEntry } from "@/lib/admin-actions";

const MAX_ENTRIES = 20;
const STORAGE_KEY = "admin_payment_reject_log_v1";

function loadInitial(): PaymentRejectLogEntry[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as PaymentRejectLogEntry[];
    return Array.isArray(parsed) ? parsed.slice(0, MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

export function PaymentRejectLogPanel({
  bg,
  border,
  text,
  textMuted,
  textHeading,
}: {
  bg: string;
  border: string;
  text: string;
  textMuted: string;
  textHeading: string;
}) {
  const [entries, setEntries] = useState<PaymentRejectLogEntry[]>(() => loadInitial());

  useEffect(() => {
    const onLog = (ev: Event) => {
      const detail = (ev as CustomEvent<PaymentRejectLogEntry>).detail;
      if (!detail) return;
      setEntries((prev) => {
        const next = [detail, ...prev].slice(0, MAX_ENTRIES);
        try {
          window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
        } catch {
          /* ignore quota */
        }
        return next;
      });
    };
    window.addEventListener(PAYMENT_REJECT_LOG_EVENT, onLog as EventListener);
    return () => window.removeEventListener(PAYMENT_REJECT_LOG_EVENT, onLog as EventListener);
  }, []);

  const clear = () => {
    setEntries([]);
    try {
      window.localStorage.removeItem(STORAGE_KEY);
    } catch {
      /* ignore */
    }
  };

  return (
    <div
      className="rounded-xl p-3 text-fs-xs mb-2"
      style={{ background: bg, border: `1px solid ${border}`, color: text }}
      role="status"
      aria-label="سجل رفض الدفع"
    >
      <div className="flex items-center justify-between mb-2">
        <div className="font-bold" style={{ color: textHeading }}>
          سجل [dashboard:payment-reject] ({entries.length})
        </div>
        <button
          type="button"
          onClick={clear}
          disabled={entries.length === 0}
          className="h-6 px-2 rounded-md text-fs-xs font-semibold disabled:opacity-40"
          style={{ background: "transparent", border: `1px solid ${border}`, color: textMuted }}
        >
          مسح السجل
        </button>
      </div>
      {entries.length === 0 ? (
        <div style={{ color: textMuted }}>لا توجد عمليات رفض دفع مسجلة بعد.</div>
      ) : (
        <ul className="space-y-2 max-h-64 overflow-y-auto tabular-nums">
          {entries.map((e, i) => (
            <li
              key={`${e.at}-${i}`}
              className="rounded-lg p-2"
              style={{
                background: e.ok ? "rgba(34,197,94,.06)" : "rgba(239,68,68,.08)",
                border: `1px solid ${e.ok ? "rgba(34,197,94,.35)" : "rgba(239,68,68,.45)"}`,
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold" style={{ color: textHeading }}>
                  {e.ok ? "✅ تم" : "❌ فشل"} · {new Date(e.at).toLocaleTimeString("ar-EG")}
                </span>
                <span style={{ color: textMuted }}>
                  {e.durationMs}ms · count: {e.dbCount ?? "—"}
                </span>
              </div>
              <div className="mt-1" style={{ color: textMuted }}>
                reg: <span style={{ color: text }}>{e.registrationId}</span>
                {e.ids.length > 1 && <span> (+{e.ids.length - 1})</span>}
              </div>
              {e.error && (
                <div className="mt-1" style={{ color: "#fca5a5" }}>
                  خطأ: {e.error}
                </div>
              )}
              <details className="mt-1">
                <summary style={{ color: textMuted, cursor: "pointer" }}>
                  before / after
                </summary>
                <pre
                  className="mt-1 p-2 rounded-md overflow-x-auto text-fs-xs"
                  style={{ background: "rgba(0,0,0,.25)", color: text }}
                >
{JSON.stringify({ before: e.before, after: e.after, clearedFields: e.clearedFields }, null, 2)}
                </pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
