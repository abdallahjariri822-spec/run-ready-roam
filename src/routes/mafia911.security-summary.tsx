import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useMemo, useState } from "react";
import { Loader2, ShieldAlert, Download, FileText, Archive } from "lucide-react";
import { toast } from "sonner";
import { AdminGuard } from "@/components/admin-guard";
import { getSecuritySummaryFn, type WindowStats } from "@/lib/security-summary.functions";
import { exportAuditLogsFn, listAuditEventTypesFn } from "@/lib/audit-export.functions";
import { getRetentionStatsFn, runRetentionFn } from "@/lib/audit-retention.functions";

export const Route = createFileRoute("/mafia911/security-summary")({
  component: () => (
    <AdminGuard>
      <SecuritySummaryPage />
    </AdminGuard>
  ),
});

function csvEscape(v: string): string {
  return `"${v.replace(/"/g, '""')}"`;
}

function StatCard({ label, value, tone }: { label: string; value: number; tone?: "bad" | "good" }) {
  return (
    <div
      className={`rounded-lg border p-3 ${
        tone === "bad" && value > 0
          ? "border-red-500/40 bg-red-500/10"
          : tone === "good"
            ? "border-green-500/30 bg-green-500/5"
            : ""
      }`}
    >
      <div className="text-fs-2xl font-bold">{value}</div>
      <div className="text-fs-xs text-muted-foreground">{label}</div>
    </div>
  );
}

function WindowBlock({ title, s }: { title: string; s: WindowStats }) {
  return (
    <div className="space-y-3 rounded-lg border p-3">
      <h2 className="text-fs-sm font-bold">{title}</h2>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        <StatCard label="محاولات دخول فاشلة" value={s.failedLogins} tone="bad" />
        <StatCard label="حظر مؤقت" value={s.rateLimited} tone="bad" />
        <StatCard label="وصول مرفوض" value={s.accessDenied} tone="bad" />
        <StatCard label="استعادة مرفوضة" value={s.recoveryDenied} tone="bad" />
        <StatCard label="دخول ناجح" value={s.successfulLogins} tone="good" />
        <StatCard label="إجمالي الأحداث" value={s.total} />
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <div className="mb-1 text-fs-xs font-medium text-muted-foreground">أعلى المسارات رفضًا</div>
          <ul className="space-y-1 text-fs-xs">
            {s.topDeniedPaths.length === 0 && <li className="text-muted-foreground">—</li>}
            {s.topDeniedPaths.map((p) => (
              <li key={p.path} className="flex justify-between gap-2 rounded border px-2 py-1">
                <span className="truncate font-mono">{p.path}</span>
                <span className="font-bold">{p.count}</span>
              </li>
            ))}
          </ul>
        </div>
        <div>
          <div className="mb-1 text-fs-xs font-medium text-muted-foreground">أكثر العناوين (IP) نشاطًا</div>
          <ul className="space-y-1 text-fs-xs">
            {s.topIps.length === 0 && <li className="text-muted-foreground">—</li>}
            {s.topIps.map((p) => (
              <li key={p.ip} className="flex justify-between gap-2 rounded border px-2 py-1">
                <span className="truncate font-mono">{p.ip}</span>
                <span className="font-bold">{p.count}</span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}

function SecuritySummaryPage() {
  const summaryFn = useServerFn(getSecuritySummaryFn);
  const typesFn = useServerFn(listAuditEventTypesFn);
  const exportFn = useServerFn(exportAuditLogsFn);
  const retentionStatsFn = useServerFn(getRetentionStatsFn);
  const runRetention = useServerFn(runRetentionFn);

  const [selectedTypes, setSelectedTypes] = useState<string[]>([]);
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [busy, setBusy] = useState<"csv" | "pdf" | "retention" | null>(null);

  const summary = useQuery({
    queryKey: ["security-summary"],
    queryFn: () => summaryFn(),
    refetchInterval: 30_000,
  });
  const types = useQuery({ queryKey: ["audit-types"], queryFn: () => typesFn() });
  const retention = useQuery({ queryKey: ["retention-stats"], queryFn: () => retentionStatsFn() });

  const filters = useMemo(
    () => ({
      types: selectedTypes.length > 0 ? selectedTypes : undefined,
      from: from ? new Date(from).toISOString() : undefined,
      to: to ? new Date(to).toISOString() : undefined,
      limit: 5000,
    }),
    [selectedTypes, from, to],
  );

  async function fetchRows() {
    const res = await exportFn({ data: filters });
    if (res.error) throw new Error(res.error);
    if (res.rows.length === 0) throw new Error("لا توجد سجلات مطابقة للفلاتر");
    return res.rows;
  }

  async function handleCsv() {
    setBusy("csv");
    try {
      const rows = await fetchRows();
      const headers = [
        "id",
        "created_at",
        "event_type",
        "description",
        "session_id",
        "registration_id",
        "page_path",
        "ip",
        "user_agent",
        "metadata",
      ];
      const body = rows
        .map((r) =>
          [
            r.id,
            r.createdAt,
            r.eventType,
            r.description ?? "",
            r.sessionId ?? "",
            r.registrationId ?? "",
            r.pagePath ?? "",
            r.ip ?? "",
            r.userAgent ?? "",
            r.metadata,
          ]
            .map((v) => csvEscape(String(v)))
            .join(","),
        )
        .join("\n");
      const csv = `\uFEFF${headers.join(",")}\n${body}`;
      const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
      const a = document.createElement("a");
      a.href = url;
      a.download = `audit-logs-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
      toast.success(`تم تصدير ${rows.length} سجل إلى CSV`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل التصدير");
    } finally {
      setBusy(null);
    }
  }

  async function handlePdf() {
    setBusy("pdf");
    try {
      const rows = await fetchRows();
      const { jsPDF } = await import("jspdf");
      const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
      const pageH = doc.internal.pageSize.getHeight();
      let y = 40;
      doc.setFontSize(14);
      doc.text("Audit Logs Export", 40, y);
      y += 18;
      doc.setFontSize(9);
      doc.text(
        `Generated: ${new Date().toISOString()}  |  Rows: ${rows.length}  |  Types: ${
          selectedTypes.length ? selectedTypes.join(", ") : "all"
        }  |  Range: ${from || "-"} .. ${to || "-"}`,
        40,
        y,
      );
      y += 20;
      doc.setFontSize(8);
      for (const r of rows) {
        if (y > pageH - 30) {
          doc.addPage();
          y = 40;
        }
        const line = `${r.createdAt}  ${r.eventType}  ${r.ip ?? "-"}  ${(r.description ?? "").slice(0, 70)}  ${r.metadata.slice(0, 60)}`;
        doc.text(line, 40, y, { maxWidth: 760 });
        y += 12;
      }
      doc.save(`audit-logs-${new Date().toISOString().slice(0, 10)}.pdf`);
      toast.success(`تم تصدير ${rows.length} سجل إلى PDF`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل التصدير");
    } finally {
      setBusy(null);
    }
  }

  async function handleRetention(mode: "archive" | "delete") {
    setBusy("retention");
    try {
      const res = await runRetention({ data: { mode, batch: 1000 } });
      if (res.error) toast.error(res.error);
      else toast.success(`تمت الأرشفة: ${res.archived} — الحذف: ${res.deleted}`);
      await retention.refetch();
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل تطبيق سياسة الاحتفاظ");
    } finally {
      setBusy(null);
    }
  }

  const s = summary.data;
  const rs = retention.data;

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">الملخّص الأمني</h1>
            <p className="text-fs-xs text-muted-foreground">
              إحصائيات آخر 24 ساعة و7 أيام، تصدير سجلّ التدقيق، وسياسة الاحتفاظ
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/mafia911" className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              رجوع
            </Link>
            <Link
              to="/mafia911/security-events"
              className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent"
            >
              الأحداث الأمنية
            </Link>
          </div>
        </div>

        {summary.isLoading && (
          <div className="flex items-center gap-2 text-fs-sm text-muted-foreground">
            <Loader2 className="h-4 w-4 animate-spin" /> جارِ التحميل…
          </div>
        )}
        {s?.error && (
          <div className="flex items-center gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-fs-xs">
            <ShieldAlert className="h-4 w-4 text-red-500" /> {s.error}
          </div>
        )}

        {s && (
          <div className="grid gap-3 lg:grid-cols-2">
            <WindowBlock title="آخر 24 ساعة" s={s.last24h} />
            <WindowBlock title="آخر 7 أيام" s={s.last7d} />
          </div>
        )}

        {/* Export */}
        <div className="space-y-3 rounded-lg border p-3">
          <h2 className="text-fs-sm font-bold">تصدير سجلّ التدقيق</h2>
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-fs-xs">
              من تاريخ
              <input
                type="datetime-local"
                value={from}
                onChange={(e) => setFrom(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-2 py-1.5 text-fs-xs"
              />
            </label>
            <label className="text-fs-xs">
              إلى تاريخ
              <input
                type="datetime-local"
                value={to}
                onChange={(e) => setTo(e.target.value)}
                className="mt-1 w-full rounded-md border bg-background px-2 py-1.5 text-fs-xs"
              />
            </label>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {(types.data?.types ?? []).map((t) => {
              const active = selectedTypes.includes(t);
              return (
                <button
                  key={t}
                  onClick={() =>
                    setSelectedTypes((prev) => (active ? prev.filter((x) => x !== t) : [...prev, t]))
                  }
                  className={`rounded-full border px-2 py-1 text-fs-xs ${
                    active ? "border-primary bg-primary/15 font-medium" : "hover:bg-accent"
                  }`}
                >
                  {t}
                </button>
              );
            })}
            {selectedTypes.length > 0 && (
              <button
                onClick={() => setSelectedTypes([])}
                className="rounded-full border px-2 py-1 text-fs-xs hover:bg-accent"
              >
                مسح الفلتر
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button
              onClick={handleCsv}
              disabled={busy !== null}
              className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent disabled:opacity-50"
            >
              {busy === "csv" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              CSV
            </button>
            <button
              onClick={handlePdf}
              disabled={busy !== null}
              className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent disabled:opacity-50"
            >
              {busy === "pdf" ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FileText className="h-3.5 w-3.5" />}
              PDF
            </button>
          </div>
        </div>

        {/* Retention */}
        <div className="space-y-3 rounded-lg border p-3">
          <h2 className="text-fs-sm font-bold">سياسة الاحتفاظ</h2>
          <p className="text-fs-xs text-muted-foreground">
            الأحداث العادية تُحفظ {rs?.retentionDays ?? 90} يومًا، والأحداث الأمنية{" "}
            {rs?.securityRetentionDays ?? 365} يومًا. الجدولة اليومية عبر{" "}
            <code className="font-mono">supabase/audit-retention.sql</code>.
          </p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            <StatCard label="إجمالي السجلات" value={rs?.total ?? 0} />
            <StatCard label="منتهية (عادية)" value={rs?.expiring ?? 0} />
            <StatCard label="منتهية (أمنية)" value={rs?.securityExpiring ?? 0} />
            <StatCard label="مؤرشفة" value={rs?.archived ?? 0} />
          </div>
          {rs?.error && <p className="text-fs-xs text-red-500">{rs.error}</p>}
          <div className="flex gap-2">
            <button
              onClick={() => handleRetention("archive")}
              disabled={busy !== null}
              className="flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent disabled:opacity-50"
            >
              {busy === "retention" ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <Archive className="h-3.5 w-3.5" />
              )}
              أرشفة ثم حذف
            </button>
            <button
              onClick={() => handleRetention("delete")}
              disabled={busy !== null}
              className="rounded-md border border-red-500/40 px-3 py-1.5 text-fs-xs text-red-500 hover:bg-red-500/10 disabled:opacity-50"
            >
              حذف نهائي بدون أرشفة
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
