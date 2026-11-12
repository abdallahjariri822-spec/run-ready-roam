import { AdminGuard } from "@/components/admin-guard";
import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { listSeoAuditAttemptsFn, type SeoAuditAttemptRow } from "@/lib/seo-audit.functions";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";

export const Route = createFileRoute("/mafia911/seo-audits")({
  component: () => (
    <AdminGuard>
      <SeoAuditsPage />
    </AdminGuard>
  ),
});

const outcomeStyles: Record<SeoAuditAttemptRow["outcome"], string> = {
  allowed: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
  throttled: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  error: "bg-red-500/15 text-red-400 border-red-500/30",
  unauthorized: "bg-red-700/20 text-red-300 border-red-700/40",
};

function SeoAuditsPage() {
  const listFn = useServerFn(listSeoAuditAttemptsFn);
  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ["seo-audit-attempts"],
    queryFn: () => listFn(),
    refetchInterval: 15000,
  });

  const [selected, setSelected] = useState<SeoAuditAttemptRow | null>(null);
  const rows = data ?? [];

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-6xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">سجلّ تدقيق SEO ({rows.length})</h1>
            <p className="text-fs-xs text-muted-foreground">
              كل محاولة لتشغيل SEO audit — مع الهوية، التوقيت، الـ IP، والنتيجة. اضغط على صفّ لعرض التفاصيل الكاملة.
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/mafia911/seo-fixes" className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              إصلاحات بالذكاء الاصطناعي
            </Link>
            <Link to="/mafia911" className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              رجوع
            </Link>
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent disabled:opacity-50"
            >
              {isFetching ? "…" : "تحديث"}
            </button>
          </div>
        </div>

        {error ? (
          <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-fs-xs text-red-400">
            تعذّر جلب السجل: {(error as Error).message}
          </div>
        ) : null}

        {!isLoading && rows.length === 0 ? (
          <div className="rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-fs-xs text-amber-300">
            لا توجد محاولات مسجّلة بعد. إذا كانت هذه أول مرة، تأكّد من تنفيذ
            <code className="mx-1 rounded bg-black/30 px-1">docs/sql/seo_audit_attempts.sql</code>
            في محرر SQL على Supabase.
          </div>
        ) : null}

        <div className="overflow-x-auto rounded-md border">
          <table className="w-full text-fs-xs">
            <thead className="bg-muted/30 text-muted-foreground">
              <tr>
                <th className="p-2 text-right">التوقيت</th>
                <th className="p-2 text-right">النتيجة</th>
                <th className="p-2 text-right">الهوية</th>
                <th className="p-2 text-right">IP</th>
                <th className="p-2 text-right">المدة</th>
                <th className="p-2 text-right">تفاصيل مختصرة</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr
                  key={r.id}
                  onClick={() => setSelected(r)}
                  className="border-t align-top cursor-pointer transition-colors hover:bg-accent/40"
                >
                  <td className="p-2 whitespace-nowrap tabular-nums">
                    {new Date(r.attempted_at).toLocaleString("ar-EG")}
                  </td>
                  <td className="p-2">
                    <span className={`inline-block rounded-md border px-2 py-0.5 ${outcomeStyles[r.outcome]}`}>
                      {r.outcome}
                    </span>
                  </td>
                  <td className="p-2 font-mono">{r.admin_identity}</td>
                  <td className="p-2 font-mono">{r.ip ?? "—"}</td>
                  <td className="p-2 tabular-nums">{r.duration_ms != null ? `${r.duration_ms}ms` : "—"}</td>
                  <td className="p-2">
                    {r.detail ? (
                      <div className="text-red-300 truncate max-w-[16rem]">{r.detail}</div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <Dialog open={!!selected} onOpenChange={(open) => !open && setSelected(null)}>
        <DialogContent dir="rtl" className="max-w-xl">
          <DialogHeader className="text-right">
            <DialogTitle>تفاصيل المحاولة</DialogTitle>
            <DialogDescription>
              معلومات كاملة عن محاولة تشغيل SEO audit.
            </DialogDescription>
          </DialogHeader>

          {selected ? (
            <div className="space-y-4 text-fs-sm text-right">
              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="text-muted-foreground text-fs-xs">النتيجة</div>
                  <span className={`inline-block rounded-md border px-2 py-0.5 ${outcomeStyles[selected.outcome]}`}>
                    {selected.outcome}
                  </span>
                </div>
                <div className="space-y-1">
                  <div className="text-muted-foreground text-fs-xs">التوقيت</div>
                  <div className="tabular-nums">{new Date(selected.attempted_at).toLocaleString("ar-EG")}</div>
                </div>
                <div className="space-y-1">
                  <div className="text-muted-foreground text-fs-xs">الهوية</div>
                  <div className="font-mono break-all">{selected.admin_identity}</div>
                </div>
                <div className="space-y-1">
                  <div className="text-muted-foreground text-fs-xs">IP</div>
                  <div className="font-mono break-all">{selected.ip ?? "—"}</div>
                </div>
                <div className="space-y-1">
                  <div className="text-muted-foreground text-fs-xs">المدة</div>
                  <div className="tabular-nums">
                    {selected.duration_ms != null ? `${selected.duration_ms} ms` : "—"}
                  </div>
                </div>
                <div className="space-y-1">
                  <div className="text-muted-foreground text-fs-xs">المعرف</div>
                  <div className="font-mono break-all text-fs-xs">{selected.id}</div>
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-muted-foreground text-fs-xs">User-Agent</div>
                <div className="rounded-md border bg-muted/30 p-2 font-mono text-fs-xs break-all whitespace-pre-wrap">
                  {selected.user_agent ?? "—"}
                </div>
              </div>

              <div className="space-y-1">
                <div className="text-muted-foreground text-fs-xs">التفاصيل الكاملة</div>
                <div className="rounded-md border bg-muted/30 p-2 font-mono text-fs-xs break-all whitespace-pre-wrap min-h-[4rem]">
                  {selected.detail ?? "—"}
                </div>
              </div>
            </div>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}
