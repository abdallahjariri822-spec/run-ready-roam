import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Download, Loader2, ShieldCheck } from "lucide-react";
import { TableSkeleton } from "@/components/TableSkeleton";
import { AdminGuard } from "@/components/admin-guard";
import {
  listPasswordAuditFn,
  PASSWORD_AUDIT_TYPES,
  type PasswordAuditRow,
} from "@/lib/password-audit.functions";

export const Route = createFileRoute("/mafia911/password-audit")({
  head: () => ({
    meta: [
      { title: "سجل تدقيق كلمة المرور — لوحة الإدارة" },
      {
        name: "description",
        content: "سجل عمليات تغيير كلمة مرور الأدمن مع الوقت وعنوان الـ IP.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => (
    <AdminGuard>
      <PasswordAuditPage />
    </AdminGuard>
  ),
});

const LABELS: Record<string, string> = {
  admin_change_password_success: "تغيير كلمة المرور (ناجح)",
  admin_change_password_failed: "كلمة المرور الحالية خاطئة",
  admin_change_password_rate_limited: "حظر مؤقت (محاولات متكررة)",
  admin_change_password_unauthorized: "محاولة بدون جلسة أدمن",
  admin_password_reset_success: "إعادة تعيين عبر الاستعادة",
  admin_recovery_denied: "طلب استعادة مرفوض",
};

function fmt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("ar-SA");
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  // Neutralize spreadsheet formula injection.
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function exportCsv(rows: PasswordAuditRow[]) {
  const header = ["الوقت", "الحدث", "الوصف", "IP", "المتصفح", "تفاصيل"];
  const lines = [
    header.map(csvCell).join(","),
    ...rows.map((r) =>
      [
        fmt(r.createdAt),
        LABELS[r.eventType] ?? r.eventType,
        r.description ?? "",
        r.ip ?? "",
        r.userAgent ?? "",
        Object.keys(r.metadata).length ? JSON.stringify(r.metadata) : "",
      ]
        .map(csvCell)
        .join(","),
    ),
  ];
  const blob = new Blob(["\uFEFF" + lines.join("\r\n")], {
    type: "text/csv;charset=utf-8;",
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = `password-audit-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function PasswordAuditPage() {
  const listFn = useServerFn(listPasswordAuditFn);
  const [eventType, setEventType] = useState<string>("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [ip, setIp] = useState("");
  const [search, setSearch] = useState("");

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["password-audit", eventType, from, to, ip],
    queryFn: () =>
      listFn({
        data: {
          ...(eventType ? { eventType: eventType as never } : {}),
          ...(from ? { from } : {}),
          ...(to ? { to } : {}),
          ...(ip ? { ip } : {}),
          limit: 500,
        },
      }),
    refetchInterval: 30_000,
  });

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((r) =>
      [r.description, r.ip, r.userAgent, JSON.stringify(r.metadata)]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [data, search]);

  const successCount = rows.filter(
    (r) => r.eventType === "admin_change_password_success",
  ).length;

  const inputCls =
    "rounded-md border bg-background px-2 py-1.5 text-fs-xs outline-none";

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">
              سجل تدقيق كلمة المرور ({rows.length})
            </h1>
            <p className="text-fs-xs text-muted-foreground">
              من غيّر كلمة المرور، ومتى، ومن أي عنوان IP — عمليات ناجحة:{" "}
              {successCount}
            </p>
          </div>
          <div className="flex gap-2">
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
              {isFetching ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                "تحديث"
              )}
            </button>
            <button
              onClick={() => exportCsv(rows)}
              disabled={rows.length === 0}
              className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              تصدير CSV
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2 rounded-lg border p-3">
          <label className="flex flex-col gap-1 text-fs-xs">
            نوع الحدث
            <select
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              className={inputCls}
            >
              <option value="">الكل</option>
              {PASSWORD_AUDIT_TYPES.map((t) => (
                <option key={t} value={t}>
                  {LABELS[t] ?? t}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-fs-xs">
            من تاريخ
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className={inputCls}
            />
          </label>
          <label className="flex flex-col gap-1 text-fs-xs">
            إلى تاريخ
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className={inputCls}
            />
          </label>
          <label className="flex flex-col gap-1 text-fs-xs">
            IP
            <input
              value={ip}
              onChange={(e) => setIp(e.target.value)}
              placeholder="1.2.3.4"
              dir="ltr"
              className={inputCls}
            />
          </label>
          <label className="flex flex-col gap-1 text-fs-xs">
            بحث نصّي
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="وصف / متصفح / تفاصيل"
              className={inputCls}
            />
          </label>
          <button
            onClick={() => {
              setEventType("");
              setFrom("");
              setTo("");
              setIp("");
              setSearch("");
            }}
            className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent"
          >
            مسح الفلاتر
          </button>
        </div>

        {data?.error && (
          <div className="rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-fs-sm">
            {data.error}
          </div>
        )}

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-fs-xs">
            <thead className="bg-muted/40">
              <tr>
                <th className="p-2 text-right">الوقت</th>
                <th className="p-2 text-right">الحدث</th>
                <th className="p-2 text-right">الوصف</th>
                <th className="p-2 text-right">IP</th>
                <th className="p-2 text-right">المتصفح</th>
                <th className="p-2 text-right">تفاصيل</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && rows.length === 0 && <TableSkeleton rows={6} cols={6} />}
              {rows.map((r) => {
                const ok = r.eventType === "admin_change_password_success";
                return (
                  <tr
                    key={r.id}
                    className={`border-t ${ok ? "" : "bg-red-500/5"}`}
                  >
                    <td className="whitespace-nowrap p-2">{fmt(r.createdAt)}</td>
                    <td className="p-2 font-medium">
                      <span className={ok ? "text-green-600" : "text-red-500"}>
                        {LABELS[r.eventType] ?? r.eventType}
                      </span>
                    </td>
                    <td className="p-2">{r.description ?? "—"}</td>
                    <td className="p-2 font-mono" dir="ltr">
                      {r.ip ?? "—"}
                    </td>
                    <td
                      className="max-w-[220px] truncate p-2 text-muted-foreground"
                      dir="ltr"
                    >
                      {r.userAgent ?? "—"}
                    </td>
                    <td className="max-w-[240px] truncate p-2 text-muted-foreground">
                      {Object.keys(r.metadata).length
                        ? JSON.stringify(r.metadata)
                        : "—"}
                    </td>
                  </tr>
                );
              })}
              {rows.length === 0 && !isLoading && (
                <tr>
                  <td
                    colSpan={6}
                    className="p-6 text-center text-muted-foreground"
                  >
                    <ShieldCheck className="mx-auto mb-2 h-5 w-5 text-green-500" />
                    لا توجد سجلات مطابقة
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
