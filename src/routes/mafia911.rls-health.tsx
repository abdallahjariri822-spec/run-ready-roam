import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { checkRlsHealthFn } from "@/lib/rls-health.functions";
import { Loader2, ShieldCheck, ShieldAlert } from "lucide-react";
import { AdminGuard } from "@/components/admin-guard";

export const Route = createFileRoute("/mafia911/rls-health")({
  component: () => (
    <AdminGuard>
      <RlsHealthPage />
    </AdminGuard>
  ),
});

type Result = {
  table: string;
  ok: boolean;
  rowCount: number;
  error: string | null;
};

function RlsHealthPage() {
  const runFn = useServerFn(checkRlsHealthFn);
  const [loading, setLoading] = useState(true);
  const [ok, setOk] = useState(false);
  const [message, setMessage] = useState("");
  const [results, setResults] = useState<Result[]>([]);

  const run = async () => {
    setLoading(true);
    try {
      const res = await runFn();
      setOk(res.ok);
      setMessage(res.message);
      setResults(res.results);
    } catch (e: any) {
      setOk(false);
      setMessage(e?.message || "خطأ في الفحص");
      setResults([]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    run();
  }, []);

  return (
    <div className="admin-page" dir="rtl">
      <div className="mx-auto max-w-3xl space-y-6">
        <div className="flex items-center justify-between">
          <h1 className="text-fs-2xl font-bold">فحص صحة RLS</h1>
          <button
            onClick={run}
            disabled={loading}
            className="rounded-md bg-primary px-4 py-2 text-fs-sm font-medium text-primary-foreground disabled:opacity-50"
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : "إعادة الفحص"}
          </button>
        </div>

        <div
          className={`flex items-center gap-3 rounded-lg border p-4 ${
            ok ? "border-green-500/40 bg-green-500/10" : "border-red-500/40 bg-red-500/10"
          }`}
        >
          {ok ? (
            <ShieldCheck className="h-6 w-6 text-green-500" />
          ) : (
            <ShieldAlert className="h-6 w-6 text-red-500" />
          )}
          <span className="font-medium">{message || (loading ? "جارٍ الفحص…" : "")}</span>
        </div>

        <div className="rounded-lg border">
          <table className="w-full text-fs-sm">
            <thead className="bg-muted/40">
              <tr>
                <th className="p-3 text-right">الجدول</th>
                <th className="p-3 text-right">الحالة</th>
                <th className="p-3 text-right">صفوف مسرّبة</th>
                <th className="p-3 text-right">رسالة</th>
              </tr>
            </thead>
            <tbody>
              {results.map((r) => (
                <tr key={r.table} className="border-t">
                  <td className="p-3 font-mono">{r.table}</td>
                  <td className="p-3">
                    {r.ok ? (
                      <span className="text-green-600">محمي</span>
                    ) : (
                      <span className="text-red-600 font-bold">تسريب</span>
                    )}
                  </td>
                  <td className="p-3">{r.rowCount}</td>
                  <td className="p-3 text-fs-xs text-muted-foreground truncate max-w-[300px]">
                    {r.error || "—"}
                  </td>
                </tr>
              ))}
              {results.length === 0 && !loading && (
                <tr>
                  <td colSpan={4} className="p-6 text-center text-muted-foreground">
                    لا نتائج
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        <p className="text-fs-xs text-muted-foreground">
          الفحص يستخدم مفتاح anon لمحاولة قراءة الجداول الحساسة. الحالة "محمي"
          تعني أن RLS يمنع أي بيانات من التسرب. الداشبورد نفسه يستخدم service
          role ولا يتأثر بهذه السياسات.
        </p>
      </div>
    </div>
  );
}
