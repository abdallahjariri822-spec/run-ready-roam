import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AdminGuard } from "@/components/admin-guard";
import { ListSkeleton } from "@/components/TableSkeleton";
import { listBeaconLogsFn } from "@/lib/beacon-logs.functions";

export const Route = createFileRoute("/mafia911/beacon-logs")({
  component: () => (
    <AdminGuard>
      <BeaconLogsPage />
    </AdminGuard>
  ),
});

function BeaconLogsPage() {
  const listFn = useServerFn(listBeaconLogsFn);
  const [onlyFailures, setOnlyFailures] = useState(false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["beacon-logs", onlyFailures],
    queryFn: () => listFn({ data: { onlyFailures, limit: 200 } }),
    refetchInterval: 15000,
  });

  const rows = data?.rows ?? [];
  const failures = rows.filter((r) => !r.ok).length;

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">سجلّ sendBeacon ({rows.length})</h1>
            <p className="text-fs-xs text-muted-foreground">
              نجاح/فشل عمليات PATCH المُرسلة عند إغلاق الصفحة — فشل: {failures}
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/mafia911" className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              رجوع
            </Link>
            <button
              onClick={() => setOnlyFailures((v) => !v)}
              className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent"
            >
              {onlyFailures ? "عرض الكل" : "الفشل فقط"}
            </button>
            <button
              onClick={() => refetch()}
              disabled={isFetching}
              className="rounded-md bg-primary px-3 py-1.5 text-fs-xs text-primary-foreground disabled:opacity-50"
            >
              تحديث
            </button>
          </div>
        </div>

        {data?.error && (
          <div className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-fs-xs text-destructive">
            {data.error}
          </div>
        )}

        {isLoading ? (
          <ListSkeleton rows={6} />
        ) : rows.length === 0 ? (
          <div className="rounded-md border border-dashed p-8 text-center text-fs-xs text-muted-foreground">
            لا توجد سجلات بعد
          </div>
        ) : (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.id} className="rounded-md border bg-card p-3 text-fs-xs">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-fs-2xs text-muted-foreground">
                  <span
                    className={`rounded px-2 py-0.5 font-mono ${
                      r.ok
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-destructive/15 text-destructive"
                    }`}
                  >
                    {r.ok ? "نجح" : "فشل"}
                  </span>
                  <span>{new Date(r.createdAt).toLocaleString()}</span>
                  {r.stage && <span>مرحلة: {r.stage}</span>}
                  {r.status != null && <span>HTTP {r.status}</span>}
                </div>
                <div className="font-semibold">{r.description}</div>
                {r.registrationId && (
                  <Link
                    to="/mafia911"
                    search={{ reg: r.registrationId } as never}
                    className="mt-1 inline-block font-mono text-fs-2xs text-primary underline"
                  >
                    reg_id: {r.registrationId}
                  </Link>
                )}
                {r.error && (
                  <pre className="mt-1 overflow-auto whitespace-pre-wrap break-all rounded bg-muted p-2 text-fs-2xs">
                    {r.error}
                  </pre>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
