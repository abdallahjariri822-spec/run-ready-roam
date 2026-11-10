import { createFileRoute, Link } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  CircleAlert,
  Clock3,
  Download,
  Loader2,
  RefreshCw,
  RotateCw,
  Trash2,
  XCircle,
} from "lucide-react";
import { AdminGuard } from "@/components/admin-guard";
import { Button } from "@/components/ui/button";
import { pingAdminBackendFn } from "@/lib/admin-health.functions";
import { testExtDbConnection } from "@/lib/ext-db-health.functions";
import { checkRlsHealthFn } from "@/lib/rls-health.functions";
import { getServerTimeFn } from "@/lib/server-time.functions";
import { adminCheckFn } from "@/lib/admin-auth.functions";
import {
  getRecentServerFnErrorsFn,
  clearServerFnErrorsFn,
} from "@/lib/server-fn-errors.functions";

export const Route = createFileRoute("/mafia911/health")({
  head: () => ({
    meta: [
      { title: "فحص صحة النظام — لوحة الإدارة" },
      { name: "description", content: "فحص اتصال وظائف الخادم وقاعدة البيانات وجلسة الإدارة." },
      { property: "og:title", content: "فحص صحة النظام — لوحة الإدارة" },
      { property: "og:description", content: "فحص اتصال وظائف الخادم وقاعدة البيانات وجلسة الإدارة." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <AdminGuard>
      <HealthPage />
    </AdminGuard>
  ),
});

type CheckState = { key: string; label: string; ok: boolean; detail: string; latencyMs: number };

type ServerFnErrorEntry = {
  id: string;
  fnId: string | null;
  path: string;
  method: string;
  name: string;
  message: string;
  stack: string | null;
  at: string;
  durationMs: number;
};

type ThresholdConfig = { count: number; windowMinutes: number };

const AUTO_REFRESH_MS = 10_000;
const THRESHOLD_STORAGE_KEY = "dashboard-health-threshold";
const DEFAULT_THRESHOLD: ThresholdConfig = { count: 5, windowMinutes: 10 };
const TIME_RANGES = [
  { key: "all", label: "الكل", minutes: 0 },
  { key: "5", label: "آخر 5 د", minutes: 5 },
  { key: "15", label: "آخر 15 د", minutes: 15 },
  { key: "60", label: "آخر ساعة", minutes: 60 },
  { key: "1440", label: "آخر 24 س", minutes: 1440 },
] as const;

function loadThreshold(): ThresholdConfig {
  if (typeof window === "undefined") return DEFAULT_THRESHOLD;
  try {
    const raw = window.localStorage.getItem(THRESHOLD_STORAGE_KEY);
    if (!raw) return DEFAULT_THRESHOLD;
    const parsed = JSON.parse(raw);
    const count = Number(parsed.count);
    const windowMinutes = Number(parsed.windowMinutes);
    if (!Number.isFinite(count) || !Number.isFinite(windowMinutes)) return DEFAULT_THRESHOLD;
    return {
      count: Math.max(1, Math.min(100, Math.round(count))),
      windowMinutes: Math.max(1, Math.min(1440, Math.round(windowMinutes))),
    };
  } catch {
    return DEFAULT_THRESHOLD;
  }
}

function toCsv(rows: ServerFnErrorEntry[]): string {
  const headers = ["at", "name", "message", "method", "path", "fnId", "durationMs", "stack"];
  const escape = (v: unknown) => {
    const s = v == null ? "" : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [headers.join(",")];
  for (const r of rows) {
    lines.push(headers.map((h) => escape((r as any)[h])).join(","));
  }
  return lines.join("\n");
}

function download(filename: string, content: string, mime: string) {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

function HealthPage() {
  const pingBackend = useServerFn(pingAdminBackendFn);
  const testDb = useServerFn(testExtDbConnection);
  const checkRls = useServerFn(checkRlsHealthFn);
  const getServerTime = useServerFn(getServerTimeFn);
  const checkAuth = useServerFn(adminCheckFn);
  const getRecentErrors = useServerFn(getRecentServerFnErrorsFn);
  const clearRecentErrors = useServerFn(clearServerFnErrorsFn);

  const [loading, setLoading] = useState(true);
  const [checks, setChecks] = useState<CheckState[]>([]);
  const [errors, setErrors] = useState<ServerFnErrorEntry[]>([]);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const [lastRun, setLastRun] = useState<Date | null>(null);
  const runningRef = useRef(false);

  const [nameFilter, setNameFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [rangeKey, setRangeKey] = useState<(typeof TIME_RANGES)[number]["key"]>("all");
  const [threshold, setThreshold] = useState<ThresholdConfig>(DEFAULT_THRESHOLD);

  useEffect(() => {
    setThreshold(loadThreshold());
  }, []);

  const updateThreshold = (patch: Partial<ThresholdConfig>) => {
    setThreshold((prev) => {
      const next = {
        count: Math.max(1, Math.min(100, Math.round(patch.count ?? prev.count))),
        windowMinutes: Math.max(1, Math.min(1440, Math.round(patch.windowMinutes ?? prev.windowMinutes))),
      };
      try {
        window.localStorage.setItem(THRESHOLD_STORAGE_KEY, JSON.stringify(next));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  const run = useCallback(async () => {
    if (runningRef.current) return;
    runningRef.current = true;
    setLoading(true);

    const timed = async <T,>(
      key: string,
      label: string,
      task: () => Promise<T>,
      inspect: (value: T) => { ok: boolean; detail: string },
    ): Promise<CheckState> => {
      const started = performance.now();
      try {
        const value = await task();
        return { key, label, ...inspect(value), latencyMs: Math.round(performance.now() - started) };
      } catch (error) {
        return {
          key,
          label,
          ok: false,
          detail: error instanceof Error ? error.message : String(error),
          latencyMs: Math.round(performance.now() - started),
        };
      }
    };

    const [results, errorsResult] = await Promise.all([
      Promise.all([
        timed("rpc", "Server functions RPC", pingBackend, (v) => ({
          ok: v.ready,
          detail: v.ready ? "جاهز" : v.message,
        })),
        timed("supabase", "Supabase الخارجية", testDb, (v) => ({
          ok: v.service_role.ok && v.publishable.ok,
          detail:
            v.service_role.ok && v.publishable.ok
              ? `Service ${v.service_role.latency_ms}ms · Public ${v.publishable.latency_ms}ms`
              : v.service_role.error || v.publishable.error || "فشل الاتصال",
        })),
        timed("auth", "جلسة الأدمن (requireSupabaseAuth)", checkAuth, (v) => ({
          ok: v.authenticated,
          detail: v.authenticated ? "الجلسة صالحة" : "الجلسة غير صالحة",
        })),
        timed("rls", "حماية RLS", checkRls, (v) => ({ ok: v.ok, detail: v.message })),
        timed("clock", "وقت الخادم", getServerTime, (v) => {
          const skew = Math.abs(Date.now() - v.now);
          return { ok: skew < 30_000, detail: `فرق الساعة ${skew}ms` };
        }),
      ]),
      getRecentErrors().catch(() => ({ errors: [] as ServerFnErrorEntry[] })),
    ]);

    setChecks(results);
    setErrors(errorsResult.errors ?? []);
    setLastRun(new Date());
    setLoading(false);
    runningRef.current = false;
  }, [checkAuth, checkRls, getRecentErrors, getServerTime, pingBackend, testDb]);

  useEffect(() => {
    void run();
  }, [run]);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = setInterval(() => {
      if (document.visibilityState === "visible") void run();
    }, AUTO_REFRESH_MS);
    return () => clearInterval(t);
  }, [autoRefresh, run]);

  const errorTypes = useMemo(() => {
    const s = new Set<string>();
    for (const e of errors) s.add(e.name);
    return Array.from(s).sort();
  }, [errors]);

  const filteredErrors = useMemo(() => {
    const range = TIME_RANGES.find((r) => r.key === rangeKey);
    const cutoff = range && range.minutes > 0 ? Date.now() - range.minutes * 60_000 : 0;
    const q = nameFilter.trim().toLowerCase();
    return errors.filter((e) => {
      if (typeFilter !== "all" && e.name !== typeFilter) return false;
      if (cutoff && new Date(e.at).getTime() < cutoff) return false;
      if (q) {
        const hay = `${e.name} ${e.message} ${e.path} ${e.fnId ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [errors, nameFilter, typeFilter, rangeKey]);

  const windowErrorCount = useMemo(() => {
    const cutoff = Date.now() - threshold.windowMinutes * 60_000;
    return errors.filter((e) => new Date(e.at).getTime() >= cutoff).length;
  }, [errors, threshold.windowMinutes]);
  const thresholdExceeded = windowErrorCount > threshold.count;

  const connectivity = useMemo(
    () => checks.filter((c) => c.key === "supabase" || c.key === "auth"),
    [checks],
  );

  const failures = checks.filter((check) => !check.ok).length;
  const overall = loading
    ? "جارٍ الفحص"
    : failures === 0 && errors.length === 0
      ? "النظام جاهز"
      : `${failures + errors.length} تنبيهات تحتاج مراجعة`;

  const clearErrors = async () => {
    await clearRecentErrors({ data: undefined } as never).catch(() => undefined);
    setErrors([]);
  };

  const exportErrors = (fmt: "json" | "csv") => {
    const rows = filteredErrors.slice(0, 10);
    const stamp = new Date().toISOString().replace(/[:.]/g, "-");
    if (fmt === "json") {
      download(`server-fn-errors-${stamp}.json`, JSON.stringify(rows, null, 2), "application/json");
    } else {
      download(`server-fn-errors-${stamp}.csv`, toCsv(rows), "text/csv;charset=utf-8");
    }
  };

  return (
    <main dir="rtl" className="admin-page">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="flex items-center gap-2 text-fs-2xl font-bold">
              <Activity className="h-6 w-6 text-primary" />فحص صحة النظام
            </h1>
            <p className="mt-1 text-fs-xs text-muted-foreground">
              تحديث تلقائي كل {AUTO_REFRESH_MS / 1000} ثوانٍ. متاح أيضاً بصيغة JSON عبر
              {" "}
              <a href="/mafia911/health.json" className="underline" target="_blank" rel="noreferrer">
                /mafia911/health.json
              </a>
              .
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/mafia911">العودة</Link>
            </Button>
            <Button
              size="sm"
              variant={autoRefresh ? "default" : "outline"}
              onClick={() => setAutoRefresh((v) => !v)}
              title="تشغيل/إيقاف التحديث التلقائي"
            >
              <RotateCw className={autoRefresh ? "animate-spin-slow" : ""} />
              {autoRefresh ? "تحديث تلقائي مفعّل" : "تحديث تلقائي متوقف"}
            </Button>
            <Button size="sm" disabled={loading} onClick={() => void run()}>
              {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} إعادة الفحص
            </Button>
            <Button
              size="sm"
              variant="destructive"
              onClick={async () => {
                try {
                  if ("caches" in window) {
                    const keys = await caches.keys();
                    await Promise.all(keys.map((k) => caches.delete(k)));
                  }
                  try {
                    window.sessionStorage.removeItem("admin:chunk-retry-count");
                  } catch {
                    /* ignore */
                  }
                } catch {
                  /* ignore */
                }
                const url = new URL(window.location.href);
                url.searchParams.set("_cb", String(Date.now()));
                window.location.replace(url.toString());
              }}
              title="مسح كاش المتصفح وإعادة تحميل الصفحة"
            >
              <Trash2 /> تحديث مع مسح كاش
            </Button>
          </div>
        </header>

        <section
          className={`flex items-center gap-3 rounded-md border p-4 ${
            loading
              ? "border-border bg-muted/30"
              : failures === 0 && errors.length === 0
                ? "border-green-500/40 bg-green-500/10"
                : "border-destructive/40 bg-destructive/10"
          }`}
          role="status"
          aria-live="polite"
        >
          {loading ? (
            <Loader2 className="h-6 w-6 animate-spin" />
          ) : failures === 0 && errors.length === 0 ? (
            <CheckCircle2 className="h-6 w-6 text-green-500" />
          ) : (
            <CircleAlert className="h-6 w-6 text-destructive" />
          )}
          <div>
            <div className="font-bold">{overall}</div>
            {lastRun && (
              <div className="text-fs-2xs text-muted-foreground">
                آخر فحص: {lastRun.toLocaleTimeString("ar-SA")}
              </div>
            )}
          </div>
        </section>

        {thresholdExceeded && (
          <section
            role="alert"
            className="flex items-start gap-3 rounded-md border border-destructive/50 bg-destructive/10 p-4"
          >
            <CircleAlert className="h-5 w-5 shrink-0 text-destructive" />
            <div className="text-fs-sm">
              <div className="font-bold text-destructive">تجاوز حد الأخطاء</div>
              <p className="mt-1 text-muted-foreground">
                رُصد {windowErrorCount} خطأ خلال آخر {threshold.windowMinutes} دقيقة (الحد {threshold.count}).
                راجع قسم الأخطاء أدناه للتفاصيل.
              </p>
            </div>
          </section>
        )}

        <section className="rounded-md border bg-card p-4">
          <h2 className="mb-3 flex items-center gap-2 font-semibold">
            <Activity className="h-4 w-4 text-primary" />
            اتصال Supabase وصدق جلسة Auth
          </h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {connectivity.length === 0 && loading
              ? Array.from({ length: 2 }, (_, i) => (
                  <div key={i} className="h-20 animate-pulse rounded-md border bg-muted/30" />
                ))
              : connectivity.map((c) => (
                  <div
                    key={c.key}
                    className={`flex items-start justify-between gap-3 rounded-md border p-3 ${
                      c.ok ? "border-green-500/40 bg-green-500/5" : "border-destructive/40 bg-destructive/5"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 font-medium">
                        {c.ok ? (
                          <CheckCircle2 className="h-4 w-4 text-green-500" />
                        ) : (
                          <XCircle className="h-4 w-4 text-destructive" />
                        )}
                        {c.label}
                      </div>
                      <p className="mt-1 break-words text-fs-xs text-muted-foreground">{c.detail}</p>
                    </div>
                    <div className="flex items-center gap-1 whitespace-nowrap text-fs-2xs text-muted-foreground">
                      <Clock3 className="h-3 w-3" />
                      {c.latencyMs}ms
                    </div>
                  </div>
                ))}
          </div>
        </section>

        <section className="rounded-md border bg-card p-4">
          <h2 className="mb-3 font-semibold">إعدادات حد الأخطاء</h2>
          <div className="flex flex-wrap items-end gap-3 text-fs-xs">
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">عدد الأخطاء (N)</span>
              <input
                type="number"
                min={1}
                max={100}
                value={threshold.count}
                onChange={(e) => updateThreshold({ count: Number(e.target.value) })}
                className="w-24 rounded-md border bg-background px-2 py-1"
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="text-muted-foreground">خلال (دقائق)</span>
              <input
                type="number"
                min={1}
                max={1440}
                value={threshold.windowMinutes}
                onChange={(e) => updateThreshold({ windowMinutes: Number(e.target.value) })}
                className="w-24 rounded-md border bg-background px-2 py-1"
              />
            </label>
            <div className={`rounded-md px-3 py-2 ${thresholdExceeded ? "bg-destructive/10 text-destructive" : "bg-muted/40 text-muted-foreground"}`}>
              الحالي: {windowErrorCount} / {threshold.count} خلال {threshold.windowMinutes} د
            </div>
          </div>
        </section>

        <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {checks.map((check) => (
            <article key={check.key} className="rounded-md border bg-card p-4">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="font-semibold">{check.label}</h2>
                  <p className="mt-2 break-words text-fs-xs text-muted-foreground">{check.detail}</p>
                </div>
                {check.ok ? (
                  <CheckCircle2 className="h-5 w-5 shrink-0 text-green-500" />
                ) : (
                  <XCircle className="h-5 w-5 shrink-0 text-destructive" />
                )}
              </div>
              <div className="mt-3 flex items-center gap-1 text-fs-2xs text-muted-foreground">
                <Clock3 className="h-3 w-3" />
                {check.latencyMs}ms
              </div>
            </article>
          ))}
          {loading &&
            checks.length === 0 &&
            Array.from({ length: 5 }, (_, i) => (
              <div key={i} className="h-32 animate-pulse rounded-md border bg-muted/30" />
            ))}
        </section>

        <section className="rounded-md border bg-card">
          <header className="flex flex-wrap items-center justify-between gap-2 border-b p-4">
            <div>
              <h2 className="flex items-center gap-2 font-semibold">
                <CircleAlert className="h-4 w-4 text-destructive" />
                آخر أخطاء server functions
              </h2>
              <p className="text-fs-2xs text-muted-foreground">
                يظهر {filteredErrors.length} من أصل {errors.length} خطأ مسجّل.
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="outline" onClick={() => exportErrors("json")} disabled={filteredErrors.length === 0}>
                <Download /> JSON
              </Button>
              <Button size="sm" variant="outline" onClick={() => exportErrors("csv")} disabled={filteredErrors.length === 0}>
                <Download /> CSV
              </Button>
              <Button size="sm" variant="outline" onClick={() => void run()} disabled={loading}>
                <RefreshCw /> تحديث
              </Button>
              <Button size="sm" variant="outline" onClick={() => void clearErrors()} disabled={errors.length === 0}>
                <Trash2 /> مسح
              </Button>
            </div>
          </header>
          <div className="flex flex-wrap gap-2 border-b p-3 text-fs-xs">
            <input
              type="search"
              value={nameFilter}
              onChange={(e) => setNameFilter(e.target.value)}
              placeholder="ابحث بالاسم أو الرسالة أو المسار…"
              className="min-w-[200px] flex-1 rounded-md border bg-background px-2 py-1"
            />
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="rounded-md border bg-background px-2 py-1"
              aria-label="نوع الخطأ"
            >
              <option value="all">كل الأنواع</option>
              {errorTypes.map((t) => (
                <option key={t} value={t}>{t}</option>
              ))}
            </select>
            <select
              value={rangeKey}
              onChange={(e) => setRangeKey(e.target.value as typeof rangeKey)}
              className="rounded-md border bg-background px-2 py-1"
              aria-label="النطاق الزمني"
            >
              {TIME_RANGES.map((r) => (
                <option key={r.key} value={r.key}>{r.label}</option>
              ))}
            </select>
            {(nameFilter || typeFilter !== "all" || rangeKey !== "all") && (
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  setNameFilter("");
                  setTypeFilter("all");
                  setRangeKey("all");
                }}
              >
                إعادة تعيين
              </Button>
            )}
          </div>
          {filteredErrors.length === 0 ? (
            <div className="p-6 text-center text-fs-xs text-muted-foreground">
              {errors.length === 0 ? "لا توجد أخطاء مسجلة حالياً." : "لا توجد أخطاء مطابقة للتصفية."}
            </div>
          ) : (
            <ul className="divide-y">
              {filteredErrors.map((err) => (
                <li key={err.id} className="p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2 text-fs-xs">
                        <span className="rounded bg-destructive/10 px-2 py-0.5 font-mono text-destructive">
                          {err.name}
                        </span>
                        <span className="text-muted-foreground">
                          {new Date(err.at).toLocaleString("ar-SA")}
                        </span>
                        <span className="text-muted-foreground">
                          <Clock3 className="mr-1 inline h-3 w-3" />
                          {err.durationMs}ms
                        </span>
                      </div>
                      <p className="mt-1 break-words text-fs-sm font-medium">{err.message}</p>
                      <p className="mt-1 break-all font-mono text-fs-2xs text-muted-foreground">
                        {err.method} {err.path}
                        {err.fnId ? ` · fn:${err.fnId}` : ""}
                      </p>
                      {err.stack && (
                        <details className="mt-2">
                          <summary className="cursor-pointer text-fs-2xs text-muted-foreground">
                            عرض stack
                          </summary>
                          <pre className="mt-1 max-h-48 overflow-auto rounded bg-muted/40 p-2 text-fs-2xs" dir="ltr">
                            {err.stack}
                          </pre>
                        </details>
                      )}
                    </div>
                    <Button size="sm" variant="outline" onClick={() => void run()} title="إعادة تشغيل فحوصات النظام">
                      <RotateCw /> إعادة المحاولة
                    </Button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </main>
  );
}
