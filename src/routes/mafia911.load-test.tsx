import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useRef, useState } from "react";
import {
  runLoadTestFn,
  preflightLoadTestFn,
  type LoadTestReport,
  type PreflightReport,
} from "@/lib/admin-load-test.functions";
import { subscribeWebVitals, collectVitals, type VitalsSnapshot } from "@/lib/perf-metrics";
import { AdminGuard } from "@/components/admin-guard";

export const Route = createFileRoute("/mafia911/load-test")({
  component: () => (
    <AdminGuard>
      <LoadTestPage />
    </AdminGuard>
  ),
  head: () => ({
    meta: [
      { title: "اختبار الحمل — Mafia911" },
      { name: "description", content: "قياس زمن الاستجابة وTTFB تحت الضغط لبيانات الداشبورد" },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
});

const MAX_AUTO_RETRIES = 4;

function LoadTestPage() {
  const run = useServerFn(runLoadTestFn);
  const preflight = useServerFn(preflightLoadTestFn);

  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<LoadTestReport | null>(null);
  const [preflightReport, setPreflightReport] = useState<PreflightReport | null>(null);
  const [preflightBusy, setPreflightBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [targetCards, setTargetCards] = useState(200);
  const [totalRequests, setTotalRequests] = useState(30);
  const [concurrency, setConcurrency] = useState(5);
  const [safeSample, setSafeSample] = useState(true);
  const [autoRetry, setAutoRetry] = useState(false);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [retryCountdown, setRetryCountdown] = useState(0);
  const [clientSamples, setClientSamples] = useState<{ i: number; ttfb: number; total: number; ok: boolean }[]>([]);
  const [clientBusy, setClientBusy] = useState(false);
  const [vitalsBefore, setVitalsBefore] = useState<VitalsSnapshot | null>(null);
  const [vitalsAfter, setVitalsAfter] = useState<VitalsSnapshot | null>(null);
  const [vitalsDuringLog, setVitalsDuringLog] = useState<{ name: string; value: number; rating?: string; t: number }[]>([]);
  const vitalsLogRef = useRef<{ name: string; value: number; rating?: string; t: number }[]>([]);
  const retryTimerRef = useRef<number | null>(null);
  const countdownTimerRef = useRef<number | null>(null);
  const cancelRetryRef = useRef(false);

  useEffect(() => {
    const unsub = subscribeWebVitals((name, value, rating) => {
      const entry = { name, value: Math.round(value * 10) / 10, rating, t: Date.now() };
      vitalsLogRef.current = [...vitalsLogRef.current.slice(-49), entry];
      setVitalsDuringLog(vitalsLogRef.current);
    });
    return unsub;
  }, []);

  useEffect(() => {
    return () => {
      cancelRetryRef.current = true;
      if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
      if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);
    };
  }, []);

  const runPreflightOnly = async () => {
    setPreflightBusy(true);
    setError(null);
    try {
      const r = await preflight({});
      setPreflightReport(r);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setPreflightBusy(false);
    }
  };

  const cancelAutoRetry = () => {
    cancelRetryRef.current = true;
    if (retryTimerRef.current) window.clearTimeout(retryTimerRef.current);
    if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);
    setRetryCountdown(0);
    setAutoRetry(false);
    setRetryAttempt(0);
  };

  const scheduleRetry = (attempt: number) => {
    if (cancelRetryRef.current || attempt > MAX_AUTO_RETRIES) {
      setAutoRetry(false);
      setRetryAttempt(0);
      setRetryCountdown(0);
      return;
    }
    const delaySec = Math.min(60, Math.pow(2, attempt) * 2); // 4,8,16,32,60
    setRetryAttempt(attempt);
    setRetryCountdown(delaySec);
    if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);
    countdownTimerRef.current = window.setInterval(() => {
      setRetryCountdown((s) => (s > 0 ? s - 1 : 0));
    }, 1000) as unknown as number;
    retryTimerRef.current = window.setTimeout(async () => {
      if (countdownTimerRef.current) window.clearInterval(countdownTimerRef.current);
      if (cancelRetryRef.current) return;
      // Verify preflight first — only proceed if columns OK
      const pre = await preflight({});
      setPreflightReport(pre);
      if (!pre.ok) {
        scheduleRetry(attempt + 1);
        return;
      }
      await trigger(true);
    }, delaySec * 1000) as unknown as number;
  };

  const trigger = async (fromRetry = false) => {
    if (!fromRetry) {
      cancelRetryRef.current = false;
      setAutoRetry(false);
      setRetryAttempt(0);
    }
    setLoading(true);
    setError(null);
    setReport(null);
    setVitalsBefore(collectVitals());
    setVitalsAfter(null);
    vitalsLogRef.current = [];
    setVitalsDuringLog([]);
    try {
      const r = await run({ data: { targetCards, totalRequests, concurrency, safeSample } });
      setReport(r);
      if (r.preflight) setPreflightReport(r.preflight);

      const failedAll = r.stoppedEarly || (r.totalRequests > 0 && r.ok === 0);
      if (failedAll && autoRetry && !cancelRetryRef.current) {
        scheduleRetry(fromRetry ? retryAttempt + 1 : 1);
      } else if (!failedAll) {
        setAutoRetry(false);
        setRetryAttempt(0);
      }
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setLoading(false);
      setTimeout(() => setVitalsAfter(collectVitals()), 500);
    }
  };

  const triggerClient = async () => {
    setClientBusy(true);
    setClientSamples([]);
    const samples: { i: number; ttfb: number; total: number; ok: boolean }[] = [];
    for (let i = 0; i < Math.min(totalRequests, 15); i++) {
      const t0 = performance.now();
      let ttfb = 0;
      try {
        const resp = await fetch(`/api/public/health?ping=${Date.now()}-${i}`, { cache: "no-store" });
        ttfb = performance.now() - t0;
        await resp.text();
        samples.push({ i, ttfb: Math.round(ttfb * 10) / 10, total: Math.round((performance.now() - t0) * 10) / 10, ok: resp.ok });
      } catch {
        samples.push({ i, ttfb: Math.round(ttfb * 10) / 10, total: Math.round((performance.now() - t0) * 10) / 10, ok: false });
      }
      setClientSamples([...samples]);
    }
    setClientBusy(false);
  };

  const showRetryBanner = autoRetry && retryAttempt > 0 && retryCountdown > 0;

  return (
    <div className="admin-page" dir="rtl">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="space-y-1">
          <h1 className="text-fs-2xl font-bold">اختبار الحمل — TTFB وزمن التحميل</h1>
          <p className="text-fs-sm text-muted-foreground">
            يحدد عدد البطاقات المطلوبة لكل طلب ويطلق دفعات متزامنة لقياس TTFB والزمن الكلي ومعدل الطلبات
            في الثانية (RPS) تحت الضغط، مع نسب مئوية دقيقة (p50/p95/p99). وضع «العينة الآمنة» يفحص
            الأعمدة أولاً ويوقف الاختبار فوراً عند اكتشاف خطأ مخطط.
          </p>
        </header>

        <PreflightCard report={preflightReport} busy={preflightBusy} onRun={runPreflightOnly} />

        <section className="rounded-xl border border-border bg-card p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <Field label="عدد البطاقات لكل طلب">
              <input
                type="number" min={10} max={2000} step={10} value={targetCards}
                onChange={(e) => setTargetCards(Number(e.target.value) || 200)}
                className="w-full rounded-md border border-border bg-background px-3 py-2"
              />
            </Field>
            <Field label="عدد الطلبات الكلي">
              <input
                type="number" min={1} max={200} value={totalRequests}
                onChange={(e) => setTotalRequests(Number(e.target.value) || 30)}
                className="w-full rounded-md border border-border bg-background px-3 py-2"
              />
            </Field>
            <Field label="التزامن (Concurrency)">
              <input
                type="number" min={1} max={20} value={concurrency}
                onChange={(e) => setConcurrency(Number(e.target.value) || 5)}
                className="w-full rounded-md border border-border bg-background px-3 py-2"
              />
            </Field>
          </div>
          <div className="flex flex-wrap gap-4 items-center">
            <label className="flex items-center gap-2 text-fs-sm">
              <input type="checkbox" checked={safeSample} onChange={(e) => setSafeSample(e.target.checked)} />
              <span>وضع العينة الآمنة (فحص الأعمدة قبل الاختبار)</span>
            </label>
            <label className="flex items-center gap-2 text-fs-sm">
              <input type="checkbox" checked={autoRetry} onChange={(e) => setAutoRetry(e.target.checked)} />
              <span>إعادة التشغيل التلقائي مع Backoff (بعد نجاح فحص الأعمدة)</span>
            </label>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={() => trigger(false)}
              disabled={loading}
              className="rounded-lg bg-primary px-6 py-3 text-primary-foreground font-semibold disabled:opacity-50"
            >
              {loading ? "جارٍ الاختبار..." : "تشغيل اختبار السيرفر"}
            </button>
            <button
              onClick={triggerClient}
              disabled={clientBusy}
              className="rounded-lg border border-border px-6 py-3 font-semibold disabled:opacity-50"
            >
              {clientBusy ? "..." : "قياس TTFB من المتصفح (health)"}
            </button>
            {showRetryBanner && (
              <button
                onClick={cancelAutoRetry}
                className="rounded-lg border border-destructive/40 bg-destructive/10 text-destructive px-6 py-3 font-semibold"
              >
                إلغاء إعادة التشغيل التلقائي
              </button>
            )}
          </div>

          {showRetryBanner && (
            <div className="rounded-md border border-amber-500/40 bg-amber-500/10 p-3 text-fs-sm">
              إعادة تشغيل تلقائية رقم {retryAttempt}/{MAX_AUTO_RETRIES} خلال {retryCountdown} ثانية — سيبدأ فقط بعد نجاح
              فحص الأعمدة.
            </div>
          )}

          {error && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-fs-sm text-destructive">
              {error}
            </div>
          )}
        </section>

        {report && report.stoppedEarly && (
          <section className="rounded-xl border border-destructive/50 bg-destructive/10 p-4 space-y-2">
            <h3 className="font-bold text-destructive">تم إيقاف الاختبار مبكراً</h3>
            <p className="text-fs-sm">{report.stopReason}</p>
            {report.preflight?.error && (
              <details className="text-fs-xs">
                <summary className="cursor-pointer text-muted-foreground">تفاصيل تقنية</summary>
                <pre className="mt-2 whitespace-pre-wrap break-all">{report.preflight.error}</pre>
              </details>
            )}
          </section>
        )}

        {report && !report.stoppedEarly && (
          <>
            <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat label="طلبات ناجحة" value={`${report.ok}/${report.totalRequests}`} />
              <Stat label="طلبات فاشلة" value={String(report.failed)} />
              <Stat label="RPS" value={String(report.rps)} />
              <Stat label="زمن التنفيذ الكلي" value={`${report.durationMs} ms`} />
            </section>

            <section className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <PercentileCard title="TTFB (ms)" s={report.ttfb} />
              <PercentileCard title="Total time (ms)" s={report.total} />
            </section>

            <FailuresSection report={report} />

            <section className="rounded-xl border border-border bg-card p-4 overflow-x-auto">
              <h3 className="font-semibold mb-3">تفاصيل العينات ({report.samples.length})</h3>
              <table className="w-full text-fs-sm">
                <thead>
                  <tr className="text-muted-foreground text-fs-xs">
                    <th className="text-right py-1">#</th>
                    <th className="text-right py-1">حالة</th>
                    <th className="text-right py-1">TTFB</th>
                    <th className="text-right py-1">الكلي</th>
                    <th className="text-right py-1">صفوف</th>
                    <th className="text-right py-1">حجم</th>
                    <th className="text-right py-1">ملاحظة</th>
                  </tr>
                </thead>
                <tbody>
                  {report.samples.map((s) => (
                    <tr key={s.index} className="border-t border-border">
                      <td className="py-1">{s.index + 1}</td>
                      <td className={s.ok ? "text-green-600" : "text-destructive"}>{s.ok ? "✓" : "✗"}</td>
                      <td>{s.ttfbMs} ms</td>
                      <td>{s.totalMs} ms</td>
                      <td>{s.rowsReturned}</td>
                      <td>{(s.bytes / 1024).toFixed(1)} KB</td>
                      <td className="text-fs-xs text-muted-foreground">
                        {s.errorHint ?? s.error ?? ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>

            <VitalsPanel before={vitalsBefore} after={vitalsAfter} log={vitalsDuringLog} />
          </>
        )}

        {clientSamples.length > 0 && (
          <section className="rounded-xl border border-border bg-card p-4">
            <h3 className="font-semibold mb-3">قياسات المتصفح (TTFB الفعلي عبر الشبكة)</h3>
            <table className="w-full text-fs-sm">
              <thead>
                <tr className="text-muted-foreground text-fs-xs">
                  <th className="text-right py-1">#</th>
                  <th className="text-right py-1">TTFB</th>
                  <th className="text-right py-1">الكلي</th>
                  <th className="text-right py-1">حالة</th>
                </tr>
              </thead>
              <tbody>
                {clientSamples.map((s) => (
                  <tr key={s.i} className="border-t border-border">
                    <td className="py-1">{s.i + 1}</td>
                    <td>{s.ttfb} ms</td>
                    <td>{s.total} ms</td>
                    <td className={s.ok ? "text-green-600" : "text-destructive"}>{s.ok ? "✓" : "✗"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        )}
      </div>
    </div>
  );
}

function PreflightCard({
  report,
  busy,
  onRun,
}: {
  report: PreflightReport | null;
  busy: boolean;
  onRun: () => void;
}) {
  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div>
          <h3 className="font-semibold">فحص الأعمدة (Preflight)</h3>
          <p className="text-fs-xs text-muted-foreground">
            يتحقق من وجود جميع الأعمدة المستخدمة في {report?.view ?? "client_registrations_admin_view"} قبل الاختبار.
          </p>
        </div>
        <button
          onClick={onRun}
          disabled={busy}
          className="rounded-md border border-border px-4 py-2 text-fs-sm font-semibold disabled:opacity-50"
        >
          {busy ? "..." : "تشغيل الفحص فقط"}
        </button>
      </div>
      {report && (
        <div className={`rounded-md border p-3 text-fs-sm ${report.ok ? "border-green-500/40 bg-green-500/10" : "border-destructive/50 bg-destructive/10"}`}>
          <div className="flex items-center gap-2 font-semibold">
            <span>{report.ok ? "✓ الأعمدة سليمة" : "✗ خلل في المخطط"}</span>
            <span className="text-fs-xs text-muted-foreground">({report.sampleMs} ms — {report.sampleRows} صف)</span>
          </div>
          {report.errorHint && <div className="mt-1 text-destructive">{report.errorHint}</div>}
          {report.missingColumns.length > 0 && (
            <div className="mt-1 text-fs-xs">أعمدة مفقودة: {report.missingColumns.join(", ")}</div>
          )}
          <details className="mt-2 text-fs-xs text-muted-foreground">
            <summary className="cursor-pointer">الأعمدة المفحوصة ({report.expectedColumns.length})</summary>
            <div className="mt-1 font-mono break-all">{report.expectedColumns.join(", ")}</div>
          </details>
          {report.error && !report.ok && (
            <details className="mt-2 text-fs-xs">
              <summary className="cursor-pointer text-muted-foreground">رسالة قاعدة البيانات الخام</summary>
              <pre className="mt-1 whitespace-pre-wrap break-all">{report.error}</pre>
            </details>
          )}
        </div>
      )}
    </section>
  );
}

function FailuresSection({ report }: { report: LoadTestReport }) {
  const failures = report.samples.filter((s) => !s.ok);
  if (failures.length === 0) return null;
  // Group by hint/error
  const groups = new Map<string, number>();
  for (const f of failures) {
    const key = f.errorHint ?? f.error ?? "غير معروف";
    groups.set(key, (groups.get(key) ?? 0) + 1);
  }
  return (
    <section className="rounded-xl border border-destructive/40 bg-destructive/5 p-4 space-y-2">
      <h3 className="font-semibold text-destructive">أسباب الفشل ({failures.length})</h3>
      <ul className="text-fs-sm space-y-1">
        {[...groups.entries()].map(([reason, count]) => (
          <li key={reason} className="flex items-start gap-2">
            <span className="rounded bg-destructive/20 text-destructive px-2 py-0.5 text-fs-xs font-bold">×{count}</span>
            <span>{reason}</span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="space-y-1 text-fs-sm">
      <span className="text-muted-foreground">{label}</span>
      {children}
    </label>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <div className="text-fs-xs text-muted-foreground">{label}</div>
      <div className="text-fs-lg font-bold mt-1">{value}</div>
    </div>
  );
}

function PercentileCard({
  title,
  s,
}: {
  title: string;
  s: { min: number; avg: number; p50: number; p95: number; p99: number; max: number };
}) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="font-semibold mb-2">{title}</div>
      <div className="grid grid-cols-3 gap-2 text-fs-sm">
        <Cell k="min" v={s.min} />
        <Cell k="avg" v={s.avg} />
        <Cell k="p50" v={s.p50} />
        <Cell k="p95" v={s.p95} />
        <Cell k="p99" v={s.p99} />
        <Cell k="max" v={s.max} />
      </div>
    </div>
  );
}

function Cell({ k, v }: { k: string; v: number }) {
  return (
    <div className="rounded-md border border-border bg-background px-2 py-1">
      <div className="text-fs-xs text-muted-foreground">{k}</div>
      <div className="font-bold">{v}</div>
    </div>
  );
}

function VitalsPanel({
  before,
  after,
  log,
}: {
  before: VitalsSnapshot | null;
  after: VitalsSnapshot | null;
  log: { name: string; value: number; rating?: string; t: number }[];
}) {
  const keys: (keyof VitalsSnapshot)[] = ["LCP", "INP", "CLS", "FCP", "TTFB"];
  const fmt = (k: keyof VitalsSnapshot, v?: { value: number; rating?: string }) => {
    if (!v) return "—";
    const unit = k === "CLS" ? "" : " ms";
    const val = k === "CLS" ? v.value.toFixed(3) : Math.round(v.value);
    return `${val}${unit}${v.rating ? ` (${v.rating})` : ""}`;
  };
  return (
    <section className="rounded-xl border border-border bg-card p-4 space-y-3">
      <h3 className="font-semibold">Web Vitals تحت الضغط (LCP / INP / CLS)</h3>
      <p className="text-fs-xs text-muted-foreground">
        قبل: لقطة قبل بدء الاختبار. بعد: لقطة بعد انتهاء الاختبار مباشرة. سجل الأحداث يعرض
        كل تحديث خلال الاختبار (مفيد لرصد قفزات INP الناتجة عن تفاعلات الواجهة أثناء الضغط).
      </p>
      <div className="overflow-x-auto">
        <table className="w-full text-fs-sm">
          <thead>
            <tr className="text-muted-foreground text-fs-xs">
              <th className="text-right py-1">مقياس</th>
              <th className="text-right py-1">قبل</th>
              <th className="text-right py-1">بعد</th>
              <th className="text-right py-1">Δ</th>
            </tr>
          </thead>
          <tbody>
            {keys.map((k) => {
              const b = before?.[k]?.value;
              const a = after?.[k]?.value;
              const delta = b != null && a != null ? a - b : null;
              return (
                <tr key={k} className="border-t border-border">
                  <td className="py-1 font-semibold">{k}</td>
                  <td>{fmt(k, before?.[k])}</td>
                  <td>{fmt(k, after?.[k])}</td>
                  <td className={delta != null && delta > 0 ? "text-destructive" : "text-green-600"}>
                    {delta == null ? "—" : k === "CLS" ? delta.toFixed(3) : `${Math.round(delta)} ms`}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {log.length > 0 && (
        <div className="pt-2 border-t border-border">
          <div className="text-fs-xs text-muted-foreground mb-1">أحداث خلال الاختبار ({log.length})</div>
          <div className="max-h-40 overflow-y-auto text-fs-xs font-mono space-y-0.5">
            {log.map((e, i) => (
              <div key={i} className="flex gap-2">
                <span className="text-muted-foreground">{new Date(e.t).toLocaleTimeString()}</span>
                <span className="font-semibold">{e.name}</span>
                <span>{e.name === "CLS" ? e.value.toFixed(3) : `${e.value} ms`}</span>
                {e.rating && <span className="text-muted-foreground">({e.rating})</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
