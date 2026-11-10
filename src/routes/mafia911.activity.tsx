import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Download, Loader2, History, RefreshCw, Eraser } from "lucide-react";
import { TableSkeleton } from "@/components/TableSkeleton";
import { toast } from "sonner";
import { AdminGuard } from "@/components/admin-guard";
import {
  listAdminActivityFn,
  purgeAdminOwnLogsFn,
  getAdminVpnIpsFn,
  type AdminActivityRow,
} from "@/lib/admin-activity.functions";

export const Route = createFileRoute("/mafia911/activity")({
  head: () => ({
    meta: [
      { title: "سجل نشاطات الأدمن — لوحة الإدارة" },
      {
        name: "description",
        content:
          "آخر عمليات الدخول والخروج والاستعادة وتغييرات كلمة مرور الأدمن.",
      },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => (
    <AdminGuard>
      <AdminActivityPage />
    </AdminGuard>
  ),
});

const LABELS: Record<string, string> = {
  admin_login_success: "دخول ناجح",
  admin_login_failed: "محاولة دخول فاشلة",
  admin_login_rate_limited: "حظر مؤقت (دخول)",
  admin_login_misconfigured: "كلمة مرور غير مهيأة",
  admin_logout: "تسجيل خروج",
  admin_access_denied: "رفض وصول (جلسة غير صالحة)",
  admin_recovery_code_sent: "إرسال رمز استعادة",
  admin_recovery_cooldown: "إعادة إرسال قبل انتهاء الانتظار",
  admin_recovery_denied: "طلب استعادة مرفوض",
  admin_password_reset_success: "إعادة تعيين كلمة المرور (استعادة)",
  admin_change_password_success: "تغيير كلمة المرور (ناجح)",
  admin_change_password_failed: "كلمة المرور الحالية خاطئة",
  admin_change_password_rate_limited: "حظر مؤقت (تغيير كلمة المرور)",
  admin_change_password_unauthorized: "محاولة تغيير بدون جلسة",
};

const GOOD = new Set([
  "admin_login_success",
  "admin_logout",
  "admin_recovery_code_sent",
  "admin_password_reset_success",
  "admin_change_password_success",
]);

const GROUPS = [
  { key: "all", label: "الكل" },
  { key: "login", label: "الدخول" },
  { key: "recovery", label: "الاستعادة" },
  { key: "password", label: "كلمة المرور" },
] as const;

function fmt(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString("ar-SA");
}

function csvCell(v: unknown): string {
  const s = v === null || v === undefined ? "" : String(v);
  const safe = /^[=+\-@\t\r]/.test(s) ? `'${s}` : s;
  return `"${safe.replace(/"/g, '""')}"`;
}

function exportCsv(rows: AdminActivityRow[]) {
  const header = ["الوقت", "الحدث", "الوصف", "IP", "المتصفح"];
  const lines = [
    header.map(csvCell).join(","),
    ...rows.map((r) =>
      [
        fmt(r.createdAt),
        LABELS[r.eventType] ?? r.eventType,
        r.description ?? "",
        r.ip ?? "",
        r.userAgent ?? "",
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
  a.download = `admin-activity-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function AdminActivityPage() {
  const listFn = useServerFn(listAdminActivityFn);
  const [group, setGroup] = useState<"all" | "login" | "recovery" | "password">(
    "all",
  );
  const [search, setSearch] = useState("");

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["admin-activity", group],
    queryFn: () => listFn({ data: { group, limit: 300 } }),
    refetchInterval: 30_000,
  });

  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const q = search.trim().toLowerCase();
    if (!q) return all;
    return all.filter((r) =>
      [r.description, r.ip, r.userAgent, LABELS[r.eventType] ?? r.eventType]
        .join(" ")
        .toLowerCase()
        .includes(q),
    );
  }, [data, search]);

  const lastLogin = useMemo(
    () => rows.find((r) => r.eventType === "admin_login_success") ?? null,
    [rows],
  );

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="flex items-center gap-2 text-fs-xl font-bold">
              <History className="h-5 w-5" />
              سجل نشاطات الأدمن ({rows.length})
            </h1>
            <p className="text-fs-xs text-muted-foreground">
              آخر عمليات الدخول والخروج والاستعادة وتغييرات كلمة المرور.
              {lastLogin ? ` — آخر دخول ناجح: ${fmt(lastLogin.createdAt)}` : ""}
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => refetch()}
              className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-fs-xs"
            >
              <RefreshCw
                className={`h-3.5 w-3.5 ${isFetching ? "animate-spin" : ""}`}
              />
              تحديث
            </button>
            <button
              type="button"
              onClick={() => exportCsv(rows)}
              disabled={rows.length === 0}
              className="inline-flex items-center gap-1 rounded-md border px-2.5 py-1.5 text-fs-xs disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              تصدير CSV
            </button>
            <PurgeButton onDone={() => refetch()} />
            <Link
              to="/mafia911"
              className="rounded-md border px-2.5 py-1.5 text-fs-xs"
            >
              رجوع
            </Link>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {GROUPS.map((g) => (
            <button
              key={g.key}
              type="button"
              onClick={() => setGroup(g.key)}
              className={`rounded-md border px-3 py-1.5 text-fs-xs ${
                group === g.key ? "bg-primary text-primary-foreground" : ""
              }`}
            >
              {g.label}
            </button>
          ))}
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="بحث (IP، وصف، متصفح)"
            className="rounded-md border bg-background px-2 py-1.5 text-fs-xs outline-none"
          />
        </div>

        {data?.error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 px-3 py-2 text-fs-xs text-destructive">
            {data.error}
          </div>
        )}

        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-right text-fs-xs">
            <thead className="bg-muted/50">
              <tr>
                <th className="px-3 py-2 font-semibold">الوقت</th>
                <th className="px-3 py-2 font-semibold">الحدث</th>
                <th className="px-3 py-2 font-semibold">الوصف</th>
                <th className="px-3 py-2 font-semibold">IP</th>
                <th className="px-3 py-2 font-semibold">المتصفح</th>
              </tr>
            </thead>
            <tbody>
              {isLoading && rows.length === 0 && <TableSkeleton rows={6} cols={5} />}
              {!isLoading && rows.length === 0 && (
                <tr>
                  <td
                    colSpan={5}
                    className="px-3 py-8 text-center text-muted-foreground"
                  >
                    لا توجد نشاطات مسجّلة
                  </td>
                </tr>
              )}
              {rows.map((r) => (
                <tr key={r.id} className="border-t align-top">
                  <td className="whitespace-nowrap px-3 py-2 text-muted-foreground">
                    {fmt(r.createdAt)}
                  </td>
                  <td className="px-3 py-2">
                    <span
                      className={`inline-block rounded-full px-2 py-0.5 font-semibold ${
                        GOOD.has(r.eventType)
                          ? "bg-emerald-500/15 text-emerald-600"
                          : "bg-destructive/15 text-destructive"
                      }`}
                    >
                      {LABELS[r.eventType] ?? r.eventType}
                    </span>
                  </td>
                  <td className="px-3 py-2">{r.description ?? "—"}</td>
                  <td className="px-3 py-2 font-mono">{r.ip ?? "—"}</td>
                  <td
                    className="max-w-[260px] truncate px-3 py-2 text-muted-foreground"
                    title={r.userAgent ?? ""}
                  >
                    {r.userAgent ?? "—"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}

function PurgeButton({ onDone }: { onDone: () => void }) {
  const purge = useServerFn(purgeAdminOwnLogsFn);
  const getIps = useServerFn(getAdminVpnIpsFn);
  const [busy, setBusy] = useState(false);

  const run = async () => {
    try {
      setBusy(true);
      const { ips: vpnIps } = await getIps();
      const extra = window.prompt(
        `مسح سجلات audit_logs المطابقة لهذه الـ IPs (مفصولة بفواصل).\nمن السرّ ADMIN_VPN_IP: ${
          vpnIps.length ? vpnIps.join(", ") : "(فارغ)"
        }\n\nأضف IPs إضافية للمسح (اختياري):`,
        "",
      );
      if (extra === null) return; // user cancelled
      const extraIps = extra
        .split(/[\s,]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const ips = Array.from(new Set([...vpnIps, ...extraIps]));
      if (ips.length === 0) {
        toast.warning("لا يوجد IPs للمسح.");
        return;
      }
      if (!window.confirm(`سيتم حذف كل السجلات المطابقة لـ:\n${ips.join(", ")}\nمتابعة؟`)) return;
      const res = await purge({ data: { ips } });
      if (!res.ok) {
        toast.error(res.error ?? "تعذّر مسح السجلات");
        return;
      }
      toast.success(`تم مسح ${res.deleted} سجل.`);
      onDone();
    } catch {
      toast.error("تعذّر مسح السجلات");
    } finally {
      setBusy(false);
    }
  };

  return (
    <button
      type="button"
      onClick={run}
      disabled={busy}
      className="inline-flex items-center gap-1 rounded-md border border-red-500/40 px-2.5 py-1.5 text-fs-xs text-red-600 hover:bg-red-500/10 disabled:opacity-50"
      title="حذف صفوف audit_logs المطابقة لعناوين IP الخاصة بالأدمن"
    >
      {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eraser className="h-3.5 w-3.5" />}
      مسح سجلاتي
    </button>
  );

}
