import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { runStressTestFn, type StressReport } from "@/lib/admin-stress-test.functions";
import { AdminGuard } from "@/components/admin-guard";

export const Route = createFileRoute("/mafia911/stress-test")({
  component: () => (
    <AdminGuard>
      <StressTestPage />
    </AdminGuard>
  ),
});

function StressTestPage() {
  const run = useServerFn(runStressTestFn);
  const [loading, setLoading] = useState(false);
  const [report, setReport] = useState<StressReport | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [windowHours, setWindowHours] = useState(24);
  const [chunkSize, setChunkSize] = useState(200);
  const [limit, setLimit] = useState(2000);

  const trigger = async () => {
    setLoading(true);
    setError(null);
    setReport(null);
    try {
      const r = await run({ data: { windowHours, chunkSize, limit } });
      setReport(r);
    } catch (e: any) {
      setError(e?.message ?? String(e));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="admin-page" dir="rtl">
      <div className="max-w-5xl mx-auto space-y-6">
        <header className="space-y-1">
          <h1 className="text-fs-2xl md:text-fs-2xl font-bold">اختبار الضغط — تغطية IP والدولة</h1>
          <p className="text-fs-sm text-muted-foreground">
            يقيس نسبة نجاح جلب بيانات الزائر (IP/الدولة) لكل تسجيل عبر نظام الدُفعات، ويقارن مع
            الطريقة القديمة (بدون تقسيم) لإثبات فعالية الإصلاح.
          </p>
        </header>

        <section className="rounded-xl border border-border bg-card p-4 space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <label className="space-y-1 text-fs-sm">
              <span className="text-muted-foreground">نافذة الوقت (ساعات)</span>
              <input
                type="number" min={1} max={720} value={windowHours}
                onChange={(e) => setWindowHours(Number(e.target.value) || 24)}
                className="w-full rounded-md border border-border bg-background px-3 py-2"
              />
            </label>
            <label className="space-y-1 text-fs-sm">
              <span className="text-muted-foreground">حجم الدفعة</span>
              <input
                type="number" min={50} max={500} step={50} value={chunkSize}
                onChange={(e) => setChunkSize(Number(e.target.value) || 200)}
                className="w-full rounded-md border border-border bg-background px-3 py-2"
              />
            </label>
            <label className="space-y-1 text-fs-sm">
              <span className="text-muted-foreground">أقصى عدد تسجيلات (Sample)</span>
              <input
                type="number" min={50} max={5000} step={50} value={limit}
                onChange={(e) => setLimit(Number(e.target.value) || 2000)}
                className="w-full rounded-md border border-border bg-background px-3 py-2"
              />
            </label>
          </div>
          <button
            onClick={trigger}
            disabled={loading}
            className="w-full md:w-auto rounded-lg bg-primary px-6 py-3 text-primary-foreground font-semibold disabled:opacity-50"
          >
            {loading ? "جارٍ التنفيذ..." : "تشغيل الاختبار"}
          </button>
          {error && (
            <div className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-fs-sm text-destructive">
              {error}
            </div>
          )}
        </section>

        {report && (
          <>
            <section className="grid grid-cols-2 md:grid-cols-4 gap-3">
              <Stat label="تسجيلات في النافذة" value={report.sampledRegistrations.toLocaleString()} />
              <Stat label="عدد الدُفعات" value={`${report.totalBatches} × ${report.chunkSize}`} />
              <Stat label="مدة التنفيذ" value={`${report.durationMs} ms`} />
              <Stat label="جلسات مُطابقة" value={report.uniqueMatched.toLocaleString()} />
            </section>

            <section className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <BigStat label="تغطية الجلسات" pct={report.coveragePct} n={report.uniqueMatched} d={report.sampledRegistrations} />
              <BigStat label="تغطية IP" pct={report.ipCoveragePct} n={report.withIp} d={report.sampledRegistrations} />
              <BigStat label="تغطية الدولة" pct={report.countryCoveragePct} n={report.withCountry} d={report.sampledRegistrations} />
            </section>

            <section className="rounded-xl border border-border bg-card p-4">
              <h3 className="font-semibold mb-2">مقارنة: الطريقة القديمة (بدون تقسيم)</h3>
              <p className="text-fs-sm">
                جربنا استعلام <code>.in()</code> واحد بـ <b>{report.unbatchedTest.tried}</b> معرّف:{" "}
                {report.unbatchedTest.ok ? (
                  <span className="text-green-600 font-semibold">نجح</span>
                ) : (
                  <>
                    <span className="text-destructive font-bold">فشل ❌</span>
                    <span className="block mt-1 text-fs-xs text-muted-foreground">{report.unbatchedTest.error}</span>
                    <span className="block mt-2 text-fs-xs">
                      ← هذا يثبت أن نظام الدُفعات (chunks) ضروري وأنه يمنع فقدان بيانات IP/الدولة.
                    </span>
                  </>
                )}
              </p>
            </section>

            <section className="rounded-xl border border-border bg-card p-4 overflow-x-auto">
              <h3 className="font-semibold mb-3">تفاصيل الدُفعات</h3>
              <table className="w-full text-fs-sm">
                <thead>
                  <tr className="text-muted-foreground text-fs-xs">
                    <th className="text-right py-1">#</th>
                    <th className="text-right py-1">الحجم</th>
                    <th className="text-right py-1">مُطابق</th>
                    <th className="text-right py-1">IP</th>
                    <th className="text-right py-1">الدولة</th>
                    <th className="text-right py-1">الزمن</th>
                    <th className="text-right py-1">الحالة</th>
                  </tr>
                </thead>
                <tbody>
                  {report.batches.map((b) => (
                    <tr key={b.index} className="border-t border-border">
                      <td className="py-1">{b.index + 1}</td>
                      <td>{b.size}</td>
                      <td>{b.matched}</td>
                      <td>{b.withIp}</td>
                      <td>{b.withCountry}</td>
                      <td>{b.ms}ms</td>
                      <td>
                        {b.ok ? (
                          <span className="text-green-600">✓</span>
                        ) : (
                          <span className="text-destructive" title={b.error}>✗ {b.error}</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          </>
        )}
      </div>
    </div>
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

function BigStat({ label, pct, n, d }: { label: string; pct: number; n: number; d: number }) {
  const color = pct >= 95 ? "text-green-600" : pct >= 80 ? "text-yellow-600" : "text-destructive";
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <div className="text-fs-sm text-muted-foreground">{label}</div>
      <div className={`text-fs-2xl font-black mt-1 ${color}`}>{pct}%</div>
      <div className="text-fs-xs text-muted-foreground mt-1">{n.toLocaleString()} / {d.toLocaleString()}</div>
      <div className="mt-2 h-2 rounded-full bg-muted overflow-hidden">
        <div className="h-full bg-primary" style={{ width: `${Math.min(100, pct)}%` }} />
      </div>
    </div>
  );
}
