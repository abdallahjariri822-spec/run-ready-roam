import { AdminGuard } from "@/components/admin-guard";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useMemo, useState } from "react";
import {
  getTrackedErrors,
  clearTrackedErrors,
  type TrackedError,
} from "@/lib/client-error-tracker";

export const Route = createFileRoute("/mafia911/errors")({
  component: () => (
    <AdminGuard>
      <ErrorsPage />
    </AdminGuard>
  ),
});

const TYPE_OPTIONS: Array<TrackedError["type"] | "all"> = [
  "all",
  "onerror",
  "unhandledrejection",
  "console.error",
  "manual",
];

// نقيّم أي "كود حالة HTTP" مطابق داخل الرسالة أو stack أو extra.
function extractStatusCode(e: TrackedError): number | null {
  const hay = `${e.message} ${e.stack ?? ""} ${e.extra ? JSON.stringify(e.extra) : ""}`;
  const m = hay.match(/\b(1\d{2}|2\d{2}|3\d{2}|4\d{2}|5\d{2})\b/);
  return m ? Number(m[1]) : null;
}

function csvEscape(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function toCsv(rows: TrackedError[]): string {
  const headers = [
    "id",
    "timestamp_iso",
    "type",
    "route",
    "status_code",
    "message",
    "stack",
    "user_agent",
    "extra_json",
  ];
  const lines = [headers.join(",")];
  for (const r of rows) {
    lines.push(
      [
        r.id,
        new Date(r.ts).toISOString(),
        r.type,
        r.route ?? "",
        extractStatusCode(r) ?? "",
        r.message,
        r.stack ?? "",
        r.userAgent ?? "",
        r.extra ? JSON.stringify(r.extra) : "",
      ]
        .map(csvEscape)
        .join(","),
    );
  }
  // BOM + CRLF لتوافق ممتاز مع Excel
  return "\uFEFF" + lines.join("\r\n");
}

function riyadhTimestamp(): string {
  const now = new Date();
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Riyadh",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  }).formatToParts(now);
  const g = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${g("year")}-${g("month")}-${g("day")}_${g("hour")}-${g("minute")}-${g("second")}`;
}

function ErrorsPage() {
  const [errors, setErrors] = useState<TrackedError[]>([]);
  const [q, setQ] = useState("");
  const [type, setType] = useState<(typeof TYPE_OPTIONS)[number]>("all");
  const [routeFilter, setRouteFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [fromLocal, setFromLocal] = useState("");
  const [toLocal, setToLocal] = useState("");
  const [debugEnabled, setDebugEnabled] = useState(false);

  useEffect(() => {
    const refresh = () => setErrors(getTrackedErrors());
    setDebugEnabled(document.cookie.split("; ").some((part) => part === "admin_debug=1"));
    refresh();
    window.addEventListener("admin-error-log-updated", refresh);
    const t = setInterval(refresh, 3000);
    return () => {
      window.removeEventListener("admin-error-log-updated", refresh);
      clearInterval(t);
    };
  }, []);

  const toggleDebug = () => {
    const next = !debugEnabled;
    document.cookie = `admin_debug=${next ? "1" : ""}; Path=/; SameSite=Strict; Max-Age=${next ? 3600 : 0}`;
    setDebugEnabled(next);
  };

  const filtered = useMemo(() => {
    const fromMs = fromLocal ? new Date(fromLocal).getTime() : null;
    const toMs = toLocal ? new Date(toLocal).getTime() : null;
    const statusNum = statusFilter.trim() ? Number(statusFilter.trim()) : null;
    const qLower = q.trim().toLowerCase();
    const routeLower = routeFilter.trim().toLowerCase();
    return errors.filter((e) => {
      if (type !== "all" && e.type !== type) return false;
      if (fromMs != null && e.ts < fromMs) return false;
      if (toMs != null && e.ts > toMs) return false;
      if (routeLower && !(e.route ?? "").toLowerCase().includes(routeLower)) return false;
      if (statusNum != null && !Number.isNaN(statusNum)) {
        const code = extractStatusCode(e);
        if (code !== statusNum) return false;
      }
      if (qLower) {
        const hay = (e.message + (e.stack ?? "") + (e.route ?? "")).toLowerCase();
        if (!hay.includes(qLower)) return false;
      }
      return true;
    });
  }, [errors, q, type, routeFilter, statusFilter, fromLocal, toLocal]);

  const downloadJson = () => {
    const blob = new Blob([JSON.stringify(filtered, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `admin-errors-${riyadhTimestamp()}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const downloadCsv = () => {
    const blob = new Blob([toCsv(filtered)], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `admin-errors-${riyadhTimestamp()}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const resetFilters = () => {
    setQ("");
    setType("all");
    setRouteFilter("");
    setStatusFilter("");
    setFromLocal("");
    setToLocal("");
  };

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">سجلّ الأخطاء ({filtered.length}/{errors.length})</h1>
            <p className="text-fs-xs text-muted-foreground">أخطاء JavaScript والوعود غير الملتقطة و console.error</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link to="/mafia911" className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              رجوع
            </Link>
            <button
              type="button"
              onClick={toggleDebug}
              aria-pressed={debugEnabled}
              className={`rounded-md border px-3 py-1.5 text-fs-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ${debugEnabled ? "bg-primary text-primary-foreground" : "hover:bg-accent"}`}
            >
              تشخيص الخادم: {debugEnabled ? "مفعّل" : "متوقف"}
            </button>
            <button onClick={downloadCsv} className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              تصدير CSV
            </button>
            <button onClick={downloadJson} className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              تصدير JSON
            </button>
            <button
              onClick={() => {
                clearTrackedErrors();
                setErrors([]);
              }}
              className="rounded-md bg-destructive px-3 py-1.5 text-fs-xs text-destructive-foreground hover:opacity-90"
            >
              مسح الكل
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-2 rounded-md border bg-card p-3">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="بحث حر في الرسالة/المسار/stack…"
            className="rounded-md border bg-background px-2 py-1.5 text-fs-xs"
          />
          <input
            value={routeFilter}
            onChange={(e) => setRouteFilter(e.target.value)}
            placeholder="فلترة حسب المسار (مثال: /mafia911)"
            className="rounded-md border bg-background px-2 py-1.5 text-fs-xs"
          />
          <input
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            inputMode="numeric"
            placeholder="كود حالة (مثال: 500)"
            className="rounded-md border bg-background px-2 py-1.5 text-fs-xs"
          />
          <select
            value={type}
            onChange={(e) => setType(e.target.value as (typeof TYPE_OPTIONS)[number])}
            className="rounded-md border bg-background px-2 py-1.5 text-fs-xs"
          >
            {TYPE_OPTIONS.map((t) => (
              <option key={t} value={t}>{t === "all" ? "كل الأنواع" : t}</option>
            ))}
          </select>
          <label className="flex items-center gap-1 text-fs-2xs text-muted-foreground">
            <span className="shrink-0">من:</span>
            <input
              type="datetime-local"
              value={fromLocal}
              onChange={(e) => setFromLocal(e.target.value)}
              className="w-full rounded-md border bg-background px-2 py-1.5 text-fs-xs"
            />
          </label>
          <label className="flex items-center gap-1 text-fs-2xs text-muted-foreground">
            <span className="shrink-0">إلى:</span>
            <input
              type="datetime-local"
              value={toLocal}
              onChange={(e) => setToLocal(e.target.value)}
              className="w-full rounded-md border bg-background px-2 py-1.5 text-fs-xs"
            />
          </label>
          <button
            type="button"
            onClick={resetFilters}
            className="col-span-full sm:col-span-1 rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent"
          >
            مسح الفلاتر
          </button>
        </div>

        {filtered.length === 0 ? (
          <div className="rounded-md border border-dashed p-8 text-center text-fs-xs text-muted-foreground">
            لا توجد أخطاء مطابقة للفلاتر 🎉
          </div>
        ) : (
          <ul className="space-y-2">
            {filtered.map((e) => {
              const code = extractStatusCode(e);
              return (
                <li key={e.id} className="rounded-md border bg-card p-3 text-fs-xs">
                  <div className="mb-1 flex flex-wrap items-center gap-2 text-fs-2xs text-muted-foreground">
                    <span className="rounded bg-muted px-2 py-0.5 font-mono">{e.type}</span>
                    <span>{new Date(e.ts).toLocaleString("ar-EG")}</span>
                    {code != null && (
                      <span className="rounded bg-destructive/15 px-2 py-0.5 font-mono text-destructive">
                        {code}
                      </span>
                    )}
                    {e.route && <span className="truncate">{e.route}</span>}
                  </div>
                  <div className="font-semibold text-destructive">{e.message}</div>
                  {e.stack && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-fs-2xs text-muted-foreground">Stack</summary>
                      <pre className="mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-fs-2xs">
                        {e.stack}
                      </pre>
                    </details>
                  )}
                  {e.extra && Object.keys(e.extra).length > 0 && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-fs-2xs text-muted-foreground">Extra</summary>
                      <pre className="mt-1 overflow-auto rounded bg-muted p-2 text-fs-2xs">
                        {JSON.stringify(e.extra, null, 2)}
                      </pre>
                    </details>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </div>
  );
}
