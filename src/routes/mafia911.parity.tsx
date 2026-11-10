import { createFileRoute, Link } from "@tanstack/react-router";
import { useCallback, useEffect, useState } from "react";
import { AdminGuard } from "@/components/admin-guard";
import { Button } from "@/components/ui/button";
import { CheckCircle2, Loader2, RefreshCw, XCircle } from "lucide-react";

type ProbeRow = {
  url: string;
  status: number;
  healthy: boolean;
  count: number;
  buildId: string | null;
  buildTime: string | null;
  latencyMs: number;
  error?: string;
};
type ParityPayload = {
  checkedAt: string;
  preview: ProbeRow;
  prod: ProbeRow;
  parity: { count: boolean; build: boolean };
};

export const Route = createFileRoute("/mafia911/parity")({
  head: () => ({
    meta: [
      { title: "تكافؤ Preview vs Production — لوحة الإدارة" },
      { name: "description", content: "مقارنة عدد البطاقات وبناء النشر بين Preview و Production." },
      { property: "og:title", content: "تكافؤ Preview vs Production" },
      { property: "og:description", content: "مقارنة عدد البطاقات وبناء النشر بين Preview و Production." },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary" },
      { name: "robots", content: "noindex,nofollow" },
    ],
  }),
  component: () => (
    <AdminGuard>
      <ParityPage />
    </AdminGuard>
  ),
});

function ProbeCard({ label, row }: { label: string; row: ProbeRow }) {
  const ok = row.healthy && row.count >= 0;
  return (
    <div
      className={`rounded-md border p-4 ${
        ok ? "border-green-500/40 bg-green-500/5" : "border-destructive/40 bg-destructive/5"
      }`}
    >
      <div className="flex items-center gap-2 font-semibold">
        {ok ? <CheckCircle2 className="h-4 w-4 text-green-500" /> : <XCircle className="h-4 w-4 text-destructive" />}
        {label}
      </div>
      <dl className="mt-2 grid grid-cols-2 gap-1 text-fs-xs text-muted-foreground">
        <dt>URL</dt>
        <dd className="truncate text-foreground/80" dir="ltr">{row.url}</dd>
        <dt>Status</dt>
        <dd>{row.status}</dd>
        <dt>عدد البطاقات</dt>
        <dd data-testid={`${label}-count`}>{row.count}</dd>
        <dt>Build</dt>
        <dd className="font-mono" data-testid={`${label}-build`}>
          {(row.buildId ?? "-").slice(0, 12)}
        </dd>
        <dt>Build time</dt>
        <dd>{row.buildTime ?? "-"}</dd>
        <dt>زمن الاستجابة</dt>
        <dd>{row.latencyMs} ms</dd>
        {row.error && (
          <>
            <dt>خطأ</dt>
            <dd className="text-destructive">{row.error}</dd>
          </>
        )}
      </dl>
    </div>
  );
}

function ParityPage() {
  const [data, setData] = useState<ParityPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/public/parity?_=${Date.now()}`, {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setData((await res.json()) as ParityPayload);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
    const t = window.setInterval(() => {
      if (document.visibilityState === "visible") void load();
    }, 60_000);
    return () => window.clearInterval(t);
  }, [load]);

  return (
    <main dir="rtl" className="admin-page">
      <div className="mx-auto max-w-4xl space-y-5">
        <header className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-fs-2xl font-bold">تكافؤ Preview vs Production</h1>
            <p className="mt-1 text-fs-xs text-muted-foreground">
              يقارن /api/public/health بين البيئتين. لا يكشف PII.
            </p>
          </div>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to="/mafia911">العودة</Link>
            </Button>
            <Button size="sm" onClick={() => void load()} disabled={loading}>
              {loading ? <Loader2 className="animate-spin" /> : <RefreshCw />} إعادة الفحص
            </Button>
          </div>
        </header>

        {error && (
          <div role="alert" className="rounded-md border border-destructive/50 bg-destructive/10 p-3 text-fs-sm">
            تعذّر جلب الفحص: {error}
          </div>
        )}

        {data && (
          <>
            <section
              className={`rounded-md border p-4 text-fs-sm ${
                data.parity.count && data.parity.build
                  ? "border-green-500/40 bg-green-500/10"
                  : "border-amber-500/40 bg-amber-500/10"
              }`}
              role="status"
              aria-live="polite"
            >
              <div className="font-bold">
                {data.parity.count && data.parity.build
                  ? "✅ متطابق"
                  : "⚠️ اختلاف — راجع التفاصيل"}
              </div>
              <div className="mt-1 text-fs-xs text-muted-foreground">
                عدد البطاقات: {data.parity.count ? "متطابق" : "مختلف"} · Build:{" "}
                {data.parity.build ? "متطابق" : "مختلف — انشر التحديث"}
              </div>
              <div className="mt-1 text-fs-2xs text-muted-foreground">
                آخر فحص: {new Date(data.checkedAt).toLocaleString("ar-SA")}
              </div>
            </section>
            <div className="grid gap-3 sm:grid-cols-2">
              <ProbeCard label="preview" row={data.preview} />
              <ProbeCard label="prod" row={data.prod} />
            </div>
          </>
        )}
      </div>
    </main>
  );
}
