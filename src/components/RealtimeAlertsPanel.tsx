import { useEffect, useState } from "react";
import { AlertTriangle, WifiOff, Wifi, RefreshCw, Trash2, CheckCircle2 } from "lucide-react";
import {
  getRtEvents,
  subscribeRtEvents,
  clearRtEvents,
  groupRtEvents,
  type RtEventKind,
} from "@/lib/realtime-status";
import { Button } from "@/components/ui/button";

const KIND_LABEL: Record<RtEventKind, string> = {
  "realtime-connected": "اتصال Realtime",
  "realtime-disconnected": "انقطاع Realtime",
  "realtime-error": "خطأ Realtime",
  "fetch-failed": "فشل الجلب",
  "fetch-recovered": "استعادة الجلب",
};

const KIND_COLOR: Record<RtEventKind, string> = {
  "realtime-connected": "text-emerald-600 dark:text-emerald-400",
  "realtime-disconnected": "text-amber-600 dark:text-amber-400",
  "realtime-error": "text-rose-600 dark:text-rose-400",
  "fetch-failed": "text-rose-600 dark:text-rose-400",
  "fetch-recovered": "text-emerald-600 dark:text-emerald-400",
};

function timeAgo(ts: number) {
  const s = Math.max(1, Math.floor((Date.now() - ts) / 1000));
  if (s < 60) return `منذ ${s} ث`;
  const m = Math.floor(s / 60);
  if (m < 60) return `منذ ${m} د`;
  const h = Math.floor(m / 60);
  if (h < 24) return `منذ ${h} س`;
  return new Date(ts).toLocaleString("ar-SA");
}

export function RealtimeAlertsPanel({ compact = false }: { compact?: boolean }) {
  const [events, setEvents] = useState(() => getRtEvents());
  const [, forceTick] = useState(0);

  useEffect(() => {
    const unsub = subscribeRtEvents(() => setEvents(getRtEvents()));
    const t = window.setInterval(() => forceTick((n) => n + 1), 15_000);
    return () => {
      unsub();
      window.clearInterval(t);
    };
  }, []);

  const groups = groupRtEvents(events);
  const problems = groups.filter((g) =>
    g.kind === "realtime-disconnected" ||
    g.kind === "realtime-error" ||
    g.kind === "fetch-failed",
  );

  if (compact && problems.length === 0) return null;

  return (
    <div className="rounded-lg border p-3 bg-card">
      <div className="flex items-center justify-between gap-2 mb-2">
        <div className="flex items-center gap-2">
          {problems.length > 0 ? (
            <AlertTriangle className="h-4 w-4 text-amber-500" aria-hidden />
          ) : (
            <CheckCircle2 className="h-4 w-4 text-emerald-500" aria-hidden />
          )}
          <h3 className="text-fs-sm font-semibold">
            تنبيهات الاتصال والجلب
            {problems.length > 0 && (
              <span className="ms-2 inline-flex items-center rounded-md bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 text-fs-2xs font-bold">
                {problems.length}
              </span>
            )}
          </h3>
        </div>
        <div className="flex items-center gap-1">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => setEvents(getRtEvents())}
            title="تحديث"
            className="h-7 w-7 p-0"
          >
            <RefreshCw className="h-3.5 w-3.5" />
          </Button>
          <Button
            size="sm"
            variant="ghost"
            onClick={() => {
              clearRtEvents();
              setEvents([]);
            }}
            title="مسح"
            className="h-7 w-7 p-0"
          >
            <Trash2 className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>

      {groups.length === 0 ? (
        <p className="text-fs-xs text-muted-foreground">لا توجد أحداث اتصال مسجلة.</p>
      ) : (
        <ul className="flex flex-col gap-1.5 max-h-64 overflow-auto">
          {groups.slice(0, compact ? 5 : 30).map((g) => {
            const Icon =
              g.kind === "realtime-connected" || g.kind === "fetch-recovered"
                ? Wifi
                : g.kind === "realtime-disconnected"
                ? WifiOff
                : AlertTriangle;
            return (
              <li
                key={`${g.kind}-${g.scope}-${g.firstTs}`}
                className="flex flex-col gap-1 rounded-md border px-2 py-1.5 text-fs-xs"
              >
                <div className="flex items-center gap-2">
                  <Icon className={`h-3.5 w-3.5 shrink-0 ${KIND_COLOR[g.kind]}`} aria-hidden />
                  <span className={`font-semibold ${KIND_COLOR[g.kind]}`}>{KIND_LABEL[g.kind]}</span>
                  <span className="text-muted-foreground break-all">{g.scope}</span>
                  <span className="ms-auto flex items-center gap-1.5 shrink-0">
                    <span className="rounded-md bg-muted px-1.5 py-0.5 font-bold">×{g.count}</span>
                    <span className="text-muted-foreground">{timeAgo(g.lastTs)}</span>
                  </span>
                </div>
                {g.message && (
                  <div className="text-muted-foreground whitespace-pre-wrap break-words ps-5">
                    {g.message}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
