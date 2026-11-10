import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, Loader2, AlertTriangle, CheckCircle2, CreditCard } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useServerFn } from "@tanstack/react-start";
import { listRepeatedCardsFn } from "@/lib/repeated-cards.functions";
import { recordRtEvent } from "@/lib/realtime-status";

type Row = Record<string, unknown>;

/**
 * Reads public.repeated_cards via supabaseAdmin (service_role).
 * - Manual refresh button (works even if Realtime is down).
 * - Auto-refresh piggybacks on the existing `admin:registrations-updated`
 *   window event — NO new Realtime channel is opened.
 * - Shows the connection status of the registrations channel via
 *   `admin:rt-status` events dispatched by /mafia911.
 */
export function RepeatedCardsPanel() {
  const fetchFn = useServerFn(listRepeatedCardsFn);
  const [rows, setRows] = useState<Row[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [lastFetch, setLastFetch] = useState<number | null>(null);
  const [rtStatus, setRtStatus] = useState<string>(() => {
    if (typeof window === "undefined") return "connecting";
    return (window as unknown as { __adminRtStatus?: string }).__adminRtStatus ?? "connecting";
  });
  const inFlight = useRef(false);
  const debounceTimer = useRef<number | null>(null);

  const load = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setLoading(true);
    setError(null);
    try {
      const data = await fetchFn({ data: { limit: 500 } });
      setRows(Array.isArray(data) ? data : []);
      setLastFetch(Date.now());
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setError(msg);
      recordRtEvent("fetch-failed", "repeated_cards", msg);
    } finally {
      setLoading(false);
      inFlight.current = false;
    }
  }, [fetchFn]);

  // Initial load.
  useEffect(() => {
    void load();
  }, [load]);

  // Piggyback on registrations updates. Debounce to avoid a burst refetch.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUpdate = () => {
      if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current);
      debounceTimer.current = window.setTimeout(() => {
        debounceTimer.current = null;
        void load();
      }, 1200);
    };
    const onStatus = (e: Event) => {
      const detail = (e as CustomEvent<{ status?: string }>).detail;
      if (detail?.status) setRtStatus(detail.status);
    };
    window.addEventListener("admin:registrations-updated", onUpdate as EventListener);
    window.addEventListener("admin:rt-status", onStatus as EventListener);
    return () => {
      window.removeEventListener("admin:registrations-updated", onUpdate as EventListener);
      window.removeEventListener("admin:rt-status", onStatus as EventListener);
      if (debounceTimer.current !== null) window.clearTimeout(debounceTimer.current);
    };
  }, [load]);

  const columns = rows.length > 0 ? Object.keys(rows[0]) : [];
  const statusLabel =
    rtStatus === "live" || rtStatus === "connected" || rtStatus === "SUBSCRIBED"
      ? "متصل"
      : rtStatus === "polling" || rtStatus === "reconnecting"
      ? "يعيد المحاولة"
      : rtStatus === "offline"
      ? "غير متصل"
      : rtStatus;
  const statusOk = statusLabel === "متصل";

  return (
    <div className="rounded-lg border p-3 bg-card">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          <CreditCard className="h-4 w-4 text-primary" aria-hidden />
          <h3 className="text-fs-sm font-semibold">البطاقات المكررة</h3>
          <span
            className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-fs-2xs font-bold ${
              statusOk
                ? "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300"
                : "bg-amber-500/15 text-amber-700 dark:text-amber-300"
            }`}
            title="حالة قناة registrations Realtime"
          >
            {statusOk ? (
              <CheckCircle2 className="h-3 w-3" aria-hidden />
            ) : (
              <AlertTriangle className="h-3 w-3" aria-hidden />
            )}
            {statusLabel}
          </span>
          <span className="text-fs-2xs text-muted-foreground">
            {rows.length} صف
            {lastFetch ? ` · آخر تحديث ${new Date(lastFetch).toLocaleTimeString("ar-SA")}` : ""}
          </span>
        </div>
        <Button size="sm" variant="outline" onClick={() => void load()} disabled={loading}>
          {loading ? (
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
          ) : (
            <RefreshCw className="h-3.5 w-3.5" />
          )}
          <span className="ms-1.5">تحديث</span>
        </Button>
      </div>

      {error && (
        <div className="mb-2 rounded-md border border-rose-500/40 bg-rose-500/10 px-2 py-1.5 text-fs-xs text-rose-700 dark:text-rose-300 whitespace-pre-wrap break-words">
          <strong>خطأ في الجلب:</strong> {error}
        </div>
      )}

      {rows.length === 0 && !loading && !error ? (
        <p className="text-fs-xs text-muted-foreground">لا توجد بطاقات مكررة حالياً.</p>
      ) : rows.length === 0 ? null : (
        <div className="overflow-auto max-h-96 rounded-md border">
          <table className="w-full text-fs-2xs">
            <thead className="bg-muted/50 sticky top-0">
              <tr>
                {columns.map((c) => (
                  <th key={c} className="text-start px-2 py-1 font-semibold whitespace-nowrap">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r, i) => (
                <tr key={i} className="border-t">
                  {columns.map((c) => (
                    <td key={c} className="px-2 py-1 whitespace-nowrap align-top">
                      {formatCell(r[c])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function formatCell(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "object") {
    try {
      return JSON.stringify(v);
    } catch {
      return String(v);
    }
  }
  return String(v);
}
