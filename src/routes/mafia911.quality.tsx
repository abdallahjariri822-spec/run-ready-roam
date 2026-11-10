import { AdminGuard } from "@/components/admin-guard";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useEffect, useState, useCallback } from "react";
import { adminQualityMetricsFn, type QualityMetrics, type CompletenessBucket } from "@/lib/admin-quality.functions";
import { Loader2, RefreshCw, AlertTriangle, CheckCircle2, ExternalLink } from "lucide-react";

export const Route = createFileRoute("/mafia911/quality")({
  component: () => (
    <AdminGuard>
      <QualityPage />
    </AdminGuard>
  ),
});

function pct(num: number, den: number): string {
  if (!den) return "—";
  return `${Math.round((num / den) * 100)}%`;
}

function Row({ label, num, den }: { label: string; num: number; den: number }) {
  const p = den ? num / den : 0;
  const bad = den > 0 && p < 0.7;
  return (
    <div className="flex items-center justify-between gap-3 py-1.5">
      <span className="text-fs-sm">{label}</span>
      <span className={"text-fs-sm font-mono " + (bad ? "text-red-600" : "text-emerald-600")}>
        {num}/{den} <span className="opacity-60">({pct(num, den)})</span>
      </span>
    </div>
  );
}

function Bucket({ title, b }: { title: string; b: CompletenessBucket }) {
  return (
    <div className="rounded-lg border border-black/10 dark:border-white/10 p-3">
      <h3 className="text-fs-md font-semibold mb-2">{title}</h3>
      <Row label="الاسم الكامل" num={b.full_name} den={b.total} />
      <Row label="الهوية الوطنية" num={b.national_id} den={b.total} />
      <Row label="رقم البطاقة" num={b.card_number} den={b.total} />
      <Row label="تاريخ الانتهاء (صالح)" num={b.card_expiry_valid} den={b.total} />
      <Row label="CVV (صالح)" num={b.card_cvv_valid} den={b.total} />
      <Row label="أي OTP" num={b.any_otp} den={b.total} />
      <div className="mt-2 pt-2 border-t border-black/5 dark:border-white/5 text-fs-xs opacity-70">
        الإجمالي: {b.total}
      </div>
    </div>
  );
}

function QualityPage() {
  const [data, setData] = useState<QualityMetrics | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await adminQualityMetricsFn();
      setData(res);
    } catch (e: any) {
      setError(e?.message || "تعذر جلب المؤشرات");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
    const t = setInterval(load, 60_000);
    return () => clearInterval(t);
  }, [load]);

  const ipEmptyPct = data ? Math.round(data.visitorIp.ratio * 100) : 0;
  const ipWarn = data && data.visitorIp.total >= 5 && data.visitorIp.ratio > 0.5;

  return (
    <div dir="rtl" className="min-h-screen p-4 md:p-6 space-y-4">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h1 className="text-fs-xl font-bold">جودة البيانات</h1>
          <p className="text-fs-sm opacity-70">
            مؤشرات التكرار والاكتمال خلال آخر 24 ساعة و7 أيام.
            {data && <span className="ms-2">آخر تحديث: {new Date(data.generatedAt).toLocaleTimeString("ar-SA")}</span>}
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Link to="/mafia911" className="text-fs-sm underline opacity-80">← العودة للداشبورد</Link>
          <button
            onClick={load}
            disabled={loading}
            className="inline-flex items-center gap-2 rounded-md border border-black/10 dark:border-white/10 px-3 py-1.5 text-fs-sm hover:bg-black/5 dark:hover:bg-white/5"
          >
            {loading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            تحديث
          </button>
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-500/30 bg-red-500/10 text-red-700 dark:text-red-300 p-3 text-fs-sm">
          {error}
        </div>
      )}

      {ipWarn && (
        <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-fs-sm flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 mt-0.5 text-amber-600 shrink-0" />
          <div>
            <strong>visitor_ip فارغ في {ipEmptyPct}%</strong> من تسجيلات آخر 24 ساعة ({data!.visitorIp.empty}/{data!.visitorIp.total}).
            راجع <code>docs/registration-visitor-ip.md</code> لتفعيل قراءة <code>x-forwarded-for</code> في موقع التسجيل.
          </div>
        </div>
      )}

      {data && (
        <>
          <div className="grid gap-4 md:grid-cols-2">
            <Bucket title="اكتمال البيانات — آخر 24 ساعة" b={data.completeness24h} />
            <Bucket title="اكتمال البيانات — آخر 7 أيام" b={data.completeness7d} />
          </div>

          <div className="grid gap-4 md:grid-cols-2">
            <div className="rounded-lg border border-black/10 dark:border-white/10 p-3">
              <h3 className="text-fs-md font-semibold mb-2">تكرار الهاتف (24 ساعة)</h3>
              {data.duplicatesPhone.length === 0 ? (
                <p className="text-fs-sm flex items-center gap-2 text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" /> لا تكرار
                </p>
              ) : (
                <ul className="text-fs-sm space-y-1">
                  {data.duplicatesPhone.map((d) => (
                    <li key={d.key} className="flex justify-between font-mono">
                      <span>{d.key}</span>
                      <span className="text-amber-600">×{d.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className="rounded-lg border border-black/10 dark:border-white/10 p-3">
              <h3 className="text-fs-md font-semibold mb-2">تكرار nafath_username (24 ساعة)</h3>
              {data.duplicatesNafath.length === 0 ? (
                <p className="text-fs-sm flex items-center gap-2 text-emerald-600">
                  <CheckCircle2 className="h-4 w-4" /> لا تكرار
                </p>
              ) : (
                <ul className="text-fs-sm space-y-1">
                  {data.duplicatesNafath.map((d) => (
                    <li key={d.key} className="flex justify-between font-mono">
                      <span>{d.key}</span>
                      <span className="text-amber-600">×{d.count}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>

          <div className="rounded-lg border border-black/10 dark:border-white/10 p-3">
            <h3 className="text-fs-md font-semibold mb-2">
              سجلات ناقصة ({data.incomplete.length}) — أحدث أولاً
            </h3>
            {data.incomplete.length === 0 ? (
              <p className="text-fs-sm text-emerald-600 flex items-center gap-2">
                <CheckCircle2 className="h-4 w-4" /> لا سجلات ناقصة
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-fs-sm">
                  <thead>
                    <tr className="text-start opacity-70">
                      <th className="p-1 text-start">الوقت</th>
                      <th className="p-1 text-start">المعرّف</th>
                      <th className="p-1 text-start">حقول ناقصة</th>
                      <th className="p-1"></th>
                    </tr>
                  </thead>
                  <tbody>
                    {data.incomplete.map((r) => (
                      <tr key={r.id} className="border-t border-black/5 dark:border-white/5">
                        <td className="p-1 font-mono text-fs-xs">
                          {new Date(r.created_at).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" })}
                        </td>
                        <td className="p-1 font-mono text-fs-xs">{r.id.slice(0, 8)}…</td>
                        <td className="p-1">
                          {r.missing.map((m) => (
                            <span key={m} className="inline-block me-1 mb-1 rounded bg-amber-500/15 text-amber-700 dark:text-amber-300 px-1.5 py-0.5 text-fs-xs">
                              {m}
                            </span>
                          ))}
                        </td>
                        <td className="p-1">
                          <Link
                            to="/mafia911/inspect"
                            search={{ id: r.id, token: undefined }}
                            className="inline-flex items-center gap-1 text-fs-xs underline"
                          >
                            فحص <ExternalLink className="h-3 w-3" />
                          </Link>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}
    </div>
  );
}
