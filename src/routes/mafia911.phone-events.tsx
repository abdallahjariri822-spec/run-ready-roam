import { createFileRoute, Link } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";
import { AdminGuard } from "@/components/admin-guard";
import { ListSkeleton } from "@/components/TableSkeleton";
import { listPhoneEventsFn } from "@/lib/phone-events.functions";

export const Route = createFileRoute("/mafia911/phone-events")({
  component: () => (
    <AdminGuard>
      <PhoneEventsPage />
    </AdminGuard>
  ),
});

function PhoneEventsPage() {
  const listFn = useServerFn(listPhoneEventsFn);
  const [onlyRejected, setOnlyRejected] = useState(false);

  const { data, isLoading, isFetching, refetch } = useQuery({
    queryKey: ["phone-events", onlyRejected],
    queryFn: () => listFn({ data: { onlyRejected, limit: 200 } }),
    refetchInterval: 15000,
  });

  const rows = data?.rows ?? [];
  const rejected = rows.filter((r) => !r.accepted).length;
  const accepted = rows.filter((r) => r.accepted).length;

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-5xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">أحداث رقم الهاتف ({rows.length})</h1>
            <p className="text-fs-xs text-muted-foreground">
              مقبول: {accepted} — مرفوض: {rejected}
            </p>
          </div>
          <div className="flex gap-2">
            <Link to="/mafia911" className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
              رجوع
            </Link>
            <button
              onClick={() => setOnlyRejected((v) => !v)}
              className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent"
            >
              {onlyRejected ? "عرض الكل" : "المرفوض فقط"}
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
            لا توجد أحداث بعد
          </div>
        ) : (
          <ul className="space-y-2">
            {rows.map((r) => (
              <li key={r.id} className="rounded-md border bg-card p-3 text-fs-xs">
                <div className="mb-1 flex flex-wrap items-center gap-2 text-fs-2xs text-muted-foreground">
                  <span
                    className={`rounded px-2 py-0.5 font-mono ${
                      r.accepted
                        ? "bg-emerald-500/15 text-emerald-400"
                        : "bg-destructive/15 text-destructive"
                    }`}
                  >
                    {r.accepted ? "مقبول" : "مرفوض"}
                  </span>
                  <span>{new Date(r.createdAt).toLocaleString()}</span>
                  {r.reason && <span>سبب: {r.reason}</span>}
                </div>
                {r.normalized && (
                  <div className="font-semibold font-mono">📞 {r.normalized}</div>
                )}
                {r.rawSample && (
                  <div className="text-fs-2xs text-muted-foreground font-mono">
                    عيّنة الإدخال: {r.rawSample}
                  </div>
                )}
                {r.registrationId && (
                  <Link
                    to="/mafia911"
                    search={{ reg: r.registrationId } as never}
                    className="mt-1 inline-block font-mono text-fs-2xs text-primary underline"
                  >
                    reg_id: {r.registrationId}
                  </Link>
                )}
                {r.sessionId && (
                  <div className="mt-0.5 font-mono text-fs-2xs text-muted-foreground">
                    session: {r.sessionId}
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
