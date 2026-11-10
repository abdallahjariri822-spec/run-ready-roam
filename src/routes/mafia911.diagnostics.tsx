import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  Activity,
  CheckCircle2,
  Loader2,
  RefreshCw,
  XCircle,
  Radio,
} from "lucide-react";
import { AdminGuard } from "@/components/admin-guard";
import { Button } from "@/components/ui/button";
import { pingAdminBackendFn } from "@/lib/admin-health.functions";
import { testExtDbConnection } from "@/lib/ext-db-health.functions";
import { countClientRegistrationsFn, listClientRegistrationsFn } from "@/lib/admin-registrations.functions";
import { supabase } from "@/integrations/supabase-ext/client";
import { recordRtEvent } from "@/lib/realtime-status";
import { RealtimeAlertsPanel } from "@/components/RealtimeAlertsPanel";

export const Route = createFileRoute("/mafia911/diagnostics")({
  head: () => ({
    meta: [
      { title: "تشخيص مباشر — لوحة الإدارة" },
      { name: "description", content: "فحص الاتصال بقاعدة البيانات وخطوات الجلب والـRealtime بشكل مباشر." },
      { property: "og:title", content: "تشخيص مباشر — لوحة الإدارة" },
      { property: "og:description", content: "فحص الاتصال والـRealtime لحظياً." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
    ],
  }),
  component: () => (
    <AdminGuard>
      <DiagnosticsPage />
    </AdminGuard>
  ),
});

type Step = {
  key: string;
  label: string;
  status: "idle" | "running" | "ok" | "fail";
  detail: string;
  ms: number;
};

const INITIAL_STEPS: Step[] = [
  { key: "backend", label: "جلسة الإدارة + الأسرار", status: "idle", detail: "", ms: 0 },
  { key: "extdb", label: "اتصال قاعدة البيانات الخارجية", status: "idle", detail: "", ms: 0 },
  { key: "count", label: "عدّ السجلات (client_registrations)", status: "idle", detail: "", ms: 0 },
  { key: "sample", label: "جلب عينة من السجلات", status: "idle", detail: "", ms: 0 },
  { key: "realtime", label: "Realtime: postgres_changes", status: "idle", detail: "", ms: 0 },
];

function DiagnosticsPage() {
  const ping = useServerFn(pingAdminBackendFn);
  const extDb = useServerFn(testExtDbConnection);
  const countFn = useServerFn(countClientRegistrationsFn);
  const listFn = useServerFn(listClientRegistrationsFn);

  const [steps, setSteps] = useState<Step[]>(INITIAL_STEPS);
  const [running, setRunning] = useState(false);
  const [lastRun, setLastRun] = useState<number | null>(null);
  const [autoRefresh, setAutoRefresh] = useState(true);
  const abortRef = useRef(false);

  const patch = useCallback((key: string, upd: Partial<Step>) => {
    setSteps((prev) => prev.map((s) => (s.key === key ? { ...s, ...upd } : s)));
  }, []);

  const runAll = useCallback(async (opts?: { auto?: boolean }) => {
    if (running) return;
    const isAuto = opts?.auto === true;
    setRunning(true);
    abortRef.current = false;
    setSteps(INITIAL_STEPS.map((s) => ({ ...s, status: "running" as const })));

    const time = async <T,>(key: string, fn: () => Promise<T>): Promise<T | null> => {
      const t0 = performance.now();
      try {
        const res = await fn();
        patch(key, { status: "ok", ms: Math.round(performance.now() - t0) });
        return res;
      } catch (e: any) {
        patch(key, {
          status: "fail",
          ms: Math.round(performance.now() - t0),
          detail: e?.message || String(e),
        });
        recordRtEvent("fetch-failed", `diagnostics:${key}`, e?.message || String(e));
        return null;
      }
    };

    // 1) backend
    const backend = await time("backend", async () => {
      const r = await ping({});
      if (!r.ready) throw new Error(r.message || "غير جاهز");
      patch("backend", { detail: `أسرار: ${r.secrets.filter((s: any) => s.valid).length}/${r.secrets.length}` });
      return r;
    });
    if (!backend) {
      setRunning(false);
      setLastRun(Date.now());
      return;
    }

    // 2) ext db
    await time("extdb", async () => {
      const r: any = await extDb({});
      const srOk = r?.service_role?.ok;
      const pubOk = r?.publishable?.ok;
      if (!srOk && !pubOk) throw new Error(r?.error || "فشل الاتصال");
      patch("extdb", {
        detail: `service_role:${srOk ? "ok" : "-"} (${r.service_role.latency_ms}ms) | publishable:${pubOk ? "ok" : "-"} (${r.publishable.latency_ms}ms) | host:${r.config.url_host || "?"}`,
      });
    });

    // 3) count
    const count = await time("count", async () => {
      const r: any = await countFn({});
      const n = typeof r === "number" ? r : (r?.count ?? r?.total ?? 0);
      patch("count", { detail: `عدد السجلات: ${n}` });
      return n as number;
    });

    // 4) sample
    await time("sample", async () => {
      const r: any = await listFn({});
      const arr: any[] = Array.isArray(r) ? r : (r?.items ?? r?.rows ?? []);
      const sample = arr.slice(0, 3).map((x) => x?.id || x?.registration_id).filter(Boolean);
      if (arr.length === 0 && (count ?? 0) > 0) throw new Error("قاعدة البيانات تحوي سجلات لكن الجلب أعاد صفر");
      patch("sample", { detail: `عناصر: ${arr.length} — عينة: ${sample.slice(0, 3).join(", ") || "—"}` });
    });

    // 5) realtime — يُنفَّذ فقط في التشغيل اليدوي/الأولي لتجنّب عاصفة قنوات
    if (!isAuto) {
      await time("realtime", async () => {
        const ch = supabase.channel(`diag-${Date.now()}`);
        let settled = false;
        let cleanup = () => {};
        try {
          await new Promise<void>((resolve, reject) => {
            const to = setTimeout(() => {
              if (settled) return;
              settled = true;
              reject(new Error("انتهت مهلة الاشتراك (>5s)"));
            }, 5000);
            ch.on("postgres_changes", { event: "*", schema: "public", table: "client_registrations" }, () => {})
              .subscribe((status) => {
                if (settled) return;
                if (status === "SUBSCRIBED") {
                  settled = true;
                  clearTimeout(to);
                  recordRtEvent("realtime-connected", "diagnostics", "postgres_changes subscribed");
                  resolve();
                } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
                  settled = true;
                  clearTimeout(to);
                  recordRtEvent("realtime-error", "diagnostics", `status=${status}`);
                  reject(new Error(`حالة القناة: ${status}`));
                }
                // CLOSED يتجاهل — يُطلَق عند removeChannel الطبيعي
              });
            cleanup = () => supabase.removeChannel(ch);
          });
        } finally {
          cleanup();
        }
        patch("realtime", { detail: "الاشتراك ناجح — postgres_changes متاح" });
      });
    } else {
      patch("realtime", { status: "ok", detail: "تم تخطي الفحص أثناء التحديث التلقائي (يعمل يدويًا فقط)" });
    }

    setLastRun(Date.now());
    setRunning(false);
  }, [ping, extDb, countFn, listFn, patch, running]);

  useEffect(() => {
    void runAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (!autoRefresh) return;
    const t = window.setInterval(() => {
      if (!running) void runAll({ auto: true });
    }, 30_000);
    return () => window.clearInterval(t);
  }, [autoRefresh, running, runAll]);

  return (
    <div className="p-4 md:p-6 max-w-4xl mx-auto flex flex-col gap-4">
      <header className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Activity className="h-5 w-5 text-primary" aria-hidden />
          <h1 className="text-fs-lg font-bold">تشخيص مباشر</h1>
        </div>
        <div className="flex items-center gap-2">
          <label className="flex items-center gap-1.5 text-fs-xs text-muted-foreground cursor-pointer">
            <input
              type="checkbox"
              checked={autoRefresh}
              onChange={(e) => setAutoRefresh(e.target.checked)}
            />
            تحديث تلقائي كل 30 ث
          </label>
          <Button size="sm" onClick={() => void runAll()} disabled={running}>
            {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            <span className="ms-1.5">إعادة الفحص</span>
          </Button>
        </div>
      </header>

      <p className="text-fs-xs text-muted-foreground">
        {lastRun ? `آخر فحص: ${new Date(lastRun).toLocaleString("ar-SA")}` : "لم يبدأ الفحص بعد"}
      </p>

      <ul className="flex flex-col gap-2">
        {steps.map((s) => {
          const Icon =
            s.status === "ok"
              ? CheckCircle2
              : s.status === "fail"
              ? XCircle
              : s.status === "running"
              ? Loader2
              : Radio;
          const color =
            s.status === "ok"
              ? "text-emerald-600 dark:text-emerald-400"
              : s.status === "fail"
              ? "text-rose-600 dark:text-rose-400"
              : s.status === "running"
              ? "text-primary"
              : "text-muted-foreground";
          return (
            <li key={s.key} className="rounded-lg border p-3 bg-card">
              <div className="flex items-center gap-2">
                <Icon className={`h-4 w-4 shrink-0 ${color} ${s.status === "running" ? "animate-spin" : ""}`} aria-hidden />
                <span className="font-semibold text-fs-sm">{s.label}</span>
                {s.ms > 0 && (
                  <span className="ms-auto text-fs-2xs text-muted-foreground">{s.ms}ms</span>
                )}
              </div>
              {s.detail && (
                <p className={`mt-1.5 text-fs-xs ${s.status === "fail" ? "text-rose-600 dark:text-rose-400" : "text-muted-foreground"}`}>
                  {s.detail}
                </p>
              )}
            </li>
          );
        })}
      </ul>

      <RealtimeAlertsPanel />
    </div>
  );
}
