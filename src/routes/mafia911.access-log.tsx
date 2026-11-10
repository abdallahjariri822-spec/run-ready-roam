import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { Loader2, ShieldAlert, Bot } from "lucide-react";
import { TableSkeleton } from "@/components/TableSkeleton";
import { AdminGuard } from "@/components/admin-guard";
import { listAccessAttemptsFn, listTelegramFailuresFn } from "@/lib/access-log.functions";

export const Route = createFileRoute("/mafia911/access-log")({
  component: () => (
    <AdminGuard>
      <AccessLogPage />
    </AdminGuard>
  ),
});

const KIND_LABEL: Record<string, { text: string; className: string }> = {
  honeypot: { text: "🍯 مصيدة", className: "bg-orange-500/15 text-orange-600 border-orange-500/30" },
  login_page: { text: "🔔 صفحة الدخول", className: "bg-blue-500/15 text-blue-600 border-blue-500/30" },
  failed_login: { text: "🚨 دخول فاشل", className: "bg-red-500/15 text-red-600 border-red-500/30" },
};

const SINCE_OPTIONS = [
  { label: "آخر ساعة", minutes: 60 },
  { label: "آخر 24 ساعة", minutes: 60 * 24 },
  { label: "آخر 7 أيام", minutes: 60 * 24 * 7 },
  { label: "آخر 30 يوم", minutes: 60 * 24 * 30 },
];

function fmt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("ar-SA");
}

function AccessLogPage() {
  const listFn = useServerFn(listAccessAttemptsFn);
  const failFn = useServerFn(listTelegramFailuresFn);

  const [kind, setKind] = useState<"all" | "honeypot" | "login_page" | "failed_login">("all");
  const [ip, setIp] = useState("");
  const [sinceMinutes, setSinceMinutes] = useState<number>(60 * 24);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["access-attempts", kind, ip, sinceMinutes],
    queryFn: () =>
      listFn({
        data: {
          kind,
          ip: ip.trim() || undefined,
          sinceMinutes,
          limit: 300,
        },
      }),
    refetchInterval: 20_000,
  });

  const { data: failData } = useQuery({
    queryKey: ["telegram-failures"],
    queryFn: () => failFn({ data: { limit: 20 } }),
    refetchInterval: 60_000,
  });

  const rows = data?.rows ?? [];
  const failures = failData?.rows ?? [];
  const counts = {
    honeypot: rows.filter((r) => r.kind === "honeypot").length,
    login_page: rows.filter((r) => r.kind === "login_page").length,
    failed_login: rows.filter((r) => r.kind === "failed_login").length,
  };

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">سجلّ محاولات الدخول ({rows.length})</h1>
            <p className="text-fs-xs text-muted-foreground">
              🍯 {counts.honeypot} — 🔔 {counts.login_page} — 🚨 {counts.failed_login}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link
              to="/mafia911"
              className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent"
            >
              رجوع
            </Link>
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent disabled:opacity-50"
            >
              {isFetching ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : "تحديث"}
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center gap-2 rounded-lg border p-3">
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as never)}
            className="rounded-md border bg-background px-2 py-1 text-fs-xs"
          >
            <option value="all">كل الأنواع</option>
            <option value="honeypot">🍯 مصيدة</option>
            <option value="login_page">🔔 صفحة الدخول</option>
            <option value="failed_login">🚨 دخول فاشل</option>
          </select>
          <select
            value={sinceMinutes}
            onChange={(e) => setSinceMinutes(Number(e.target.value))}
            className="rounded-md border bg-background px-2 py-1 text-fs-xs"
          >
            {SINCE_OPTIONS.map((o) => (
              <option key={o.minutes} value={o.minutes}>
                {o.label}
              </option>
            ))}
          </select>
          <input
            type="text"
            value={ip}
            onChange={(e) => setIp(e.target.value)}
            placeholder="فلترة بالـ IP"
            className="w-48 rounded-md border bg-background px-2 py-1 font-mono text-fs-xs"
          />
        </div>

        {/* Telegram failures alert */}
        {failures.length > 0 && (
          <div className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-fs-xs">
            <ShieldAlert className="mt-0.5 h-4 w-4 text-red-500" />
            <div className="flex-1">
              <div className="font-semibold text-red-600">
                {failures.length} إشعار Telegram فشل بشكل دائم (محفوظ في قاعدة البيانات)
              </div>
              <div className="mt-1 text-muted-foreground">
                آخر خطأ: {failures[0]?.last_error ?? "—"} (HTTP {failures[0]?.status_code ?? "?"})
              </div>
            </div>
          </div>
        )}

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-fs-xs">
            <thead className="bg-muted/40">
              <tr>
                <th className="p-2 text-right">الوقت</th>
                <th className="p-2 text-right">النوع</th>
                <th className="p-2 text-right">IP</th>
                <th className="p-2 text-right">المسار</th>
                <th className="p-2 text-right">الجهاز</th>
                <th className="p-2 text-right">الحالة</th>
                <th className="p-2 text-right">السبب</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && rows.length === 0 && <TableSkeleton rows={6} cols={7} />}
              {rows.map((r) => {
                const label = KIND_LABEL[r.kind] ?? { text: r.kind, className: "" };
                return (
                  <tr key={r.id} className="border-t">
                    <td className="whitespace-nowrap p-2">{fmt(r.createdAt)}</td>
                    <td className="p-2">
                      <span className={`rounded-full border px-2 py-0.5 font-semibold ${label.className}`}>
                        {label.text}
                      </span>
                    </td>
                    <td className="p-2 font-mono">{r.ip ?? "—"}</td>
                    <td className="max-w-[220px] truncate p-2 font-mono">{r.path ?? "—"}</td>
                    <td className="p-2">
                      <div className="flex items-center gap-1">
                        {r.isBot && (
                          <span title="Bot detected" className="inline-flex">
                            <Bot className="h-3 w-3 text-orange-500" />
                          </span>
                        )}
                        <span className="text-muted-foreground">
                          {r.deviceType ?? "—"} · {r.os ?? "—"} · {r.browser ?? "—"}
                        </span>
                      </div>
                    </td>
                    <td className="p-2">
                      {r.notified ? (
                        <span className="text-green-600">✓ أُرسل</span>
                      ) : r.suppressed ? (
                        <span className="text-muted-foreground">مكرّر</span>
                      ) : (
                        <span className="text-red-600">لم يُرسل</span>
                      )}
                    </td>
                    <td className="max-w-[200px] truncate p-2 text-muted-foreground">
                      {r.reason ?? "—"}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && !isLoading && (
                <tr>
                  <td colSpan={7} className="p-6 text-center text-muted-foreground">
                    لا توجد محاولات في النطاق المحدد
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
