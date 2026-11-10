import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { ShieldAlert, ShieldCheck, Loader2 } from "lucide-react";
import { TableSkeleton } from "@/components/TableSkeleton";
import { AdminGuard } from "@/components/admin-guard";
import { listSecurityEventsFn } from "@/lib/security-events.functions";

export const Route = createFileRoute("/mafia911/security-events")({
  component: () => (
    <AdminGuard>
      <SecurityEventsPage />
    </AdminGuard>
  ),
});

const LABELS: Record<string, string> = {
  admin_login_failed: "محاولة دخول فاشلة",
  admin_login_rate_limited: "حظر مؤقت (محاولات متكررة)",
  admin_login_misconfigured: "خلل في إعداد كلمة المرور",
  admin_access_denied: "وصول مرفوض لدالة إدارية",
  admin_recovery_denied: "طلب استعادة مرفوض",
  admin_login_success: "دخول ناجح",
};

function fmt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("ar-SA");
}

function SecurityEventsPage() {
  const listFn = useServerFn(listSecurityEventsFn);
  const [onlyAlerts, setOnlyAlerts] = useState(true);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["security-events", onlyAlerts],
    queryFn: () => listFn({ data: { onlyAlerts, limit: 200 } }),
    refetchInterval: 15_000,
  });

  const rows = data?.rows ?? [];
  const alerts = rows.filter((r) => r.isAlert).length;

  // Mark visited so the sidebar badge resets.
  useEffect(() => {
    if (rows.length > 0) {
      try {
        window.localStorage.setItem("security:lastSeenAlertAt", rows[0]!.createdAt);
      } catch {
        /* ignore */
      }
    }
  }, [rows]);

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">سجلّ الأحداث الأمنية ({rows.length})</h1>
            <p className="text-fs-xs text-muted-foreground">
              محاولات الدخول الفاشلة وعمليات الوصول المرفوضة — تنبيهات: {alerts}
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/mafia911" className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              رجوع
            </Link>
            <button
              onClick={() => setOnlyAlerts((v) => !v)}
              className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent"
            >
              {onlyAlerts ? "عرض الكل" : "التنبيهات فقط"}
            </button>
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent disabled:opacity-50"
            >
              {isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "تحديث"}
            </button>
          </div>
        </div>

        <div
          className={`flex items-center gap-3 rounded-lg border p-3 ${
            alerts === 0 ? "border-green-500/40 bg-green-500/10" : "border-red-500/40 bg-red-500/10"
          }`}
        >
          {alerts === 0 ? (
            <ShieldCheck className="h-5 w-5 text-green-500" />
          ) : (
            <ShieldAlert className="h-5 w-5 text-red-500" />
          )}
          <span className="text-fs-sm font-medium">
            {alerts === 0 ? "لا توجد محاولات مشبوهة في آخر السجلات" : `${alerts} حدث أمني يحتاج مراجعة`}
          </span>
        </div>

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-fs-xs">
            <thead className="bg-muted/40">
              <tr>
                <th className="p-2 text-right">الوقت</th>
                <th className="p-2 text-right">الحدث</th>
                <th className="p-2 text-right">الوصف</th>
                <th className="p-2 text-right">IP</th>
                <th className="p-2 text-right">تفاصيل</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && rows.length === 0 && <TableSkeleton rows={6} cols={5} />}
              {rows.map((r) => (
                <tr key={r.id} className={`border-t ${r.isAlert ? "bg-red-500/5" : ""}`}>
                  <td className="whitespace-nowrap p-2">{fmt(r.createdAt)}</td>
                  <td className="p-2 font-medium">
                    <span className={r.isAlert ? "text-red-500" : "text-green-600"}>
                      {LABELS[r.eventType] ?? r.eventType}
                    </span>
                  </td>
                  <td className="p-2">{r.description ?? "—"}</td>
                  <td className="p-2 font-mono">{r.ip ?? "—"}</td>
                  <td className="max-w-[280px] truncate p-2 text-muted-foreground">
                    {Object.keys(r.metadata).length > 0 ? JSON.stringify(r.metadata) : "—"}
                  </td>
                </tr>
              ))}
              {rows.length === 0 && !isLoading && (
                <tr>
                  <td colSpan={5} className="p-6 text-center text-muted-foreground">
                    لا أحداث
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
