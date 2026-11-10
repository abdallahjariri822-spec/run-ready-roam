import { createFileRoute } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useState } from "react";
import { getDbSourceInfoFn } from "@/lib/ext-db-health.functions";
import { Database, Server, RefreshCw, ExternalLink, Loader2 } from "lucide-react";
import { AdminGuard } from "@/components/admin-guard";

export const Route = createFileRoute("/mafia911/db-source")({
  head: () => ({
    meta: [
      { title: "مصدر قاعدة البيانات — لوحة الإدارة" },
      { name: "description", content: "عرض مصدر قاعدة البيانات النشط للداشبورد." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => (
    <AdminGuard>
      <DbSourcePage />
    </AdminGuard>
  ),
});

function DbSourcePage() {
  const runFn = useServerFn(getDbSourceInfoFn);
  const [loading, setLoading] = useState(true);
  const [source, setSource] = useState<string | null>(null);
  const [host, setHost] = useState<string | null>(null);
  const [envVar, setEnvVar] = useState<string | null>(null);
  const [hint, setHint] = useState<string>("");
  const [error, setError] = useState<string | null>(null);

  const run = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await runFn();
      setSource(res.source);
      setHost(res.host);
      setEnvVar(res.envVar);
      setHint(res.hint);
    } catch (e: any) {
      setError(e?.message || "تعذّر جلب معلومات مصدر قاعدة البيانات");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    run();
  }, []);

  const isExt = source === "ext";
  const sourceLabel = isExt ? "قاعدة Supabase الثانية (EXT)" : "قاعدة Supabase الرئيسية (MAIN)";
  const sourceColor = isExt ? "#22c55e" : "#3b82f6";

  return (
    <div className="admin-page" dir="rtl">
      <div className="mx-auto max-w-2xl space-y-6">
        <div className="flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <div
              className="h-10 w-10 rounded-xl flex items-center justify-center shrink-0"
              style={{ background: `color-mix(in oklab, ${sourceColor} 18%, transparent)` }}
            >
              <Database className="h-5 w-5" style={{ color: sourceColor }} />
            </div>
            <div>
              <h1 className="text-fs-xl font-bold" style={{ color: "var(--admin-text-heading)" }}>
                مصدر قاعدة البيانات
              </h1>
              <p className="text-fs-sm" style={{ color: "var(--admin-text-muted)" }}>
                المصدر النشط لاستعلامات الداشبورد
              </p>
            </div>
          </div>
          <button
            onClick={run}
            disabled={loading}
            className="h-9 px-3 rounded-lg flex items-center gap-2 text-fs-sm font-semibold transition-colors hover:opacity-90"
            style={{
              background: "var(--admin-bg-header)",
              color: "var(--admin-text-secondary)",
              border: "1px solid var(--admin-border)",
            }}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />}
            تحديث
          </button>
        </div>

        {error ? (
          <div
            className="rounded-xl border p-4 flex items-start gap-3"
            style={{
              background: "color-mix(in oklab, #ef4444 10%, transparent)",
              borderColor: "color-mix(in oklab, #ef4444 30%, transparent)",
              color: "var(--admin-text-primary)",
            }}
          >
            <span className="text-fs-sm font-medium">{error}</span>
          </div>
        ) : (
          <div
            className="rounded-xl border p-6 space-y-6"
            style={{
              background: "var(--admin-bg-header)",
              borderColor: "var(--admin-border)",
            }}
          >
            <div className="flex flex-col sm:flex-row sm:items-center gap-4 sm:gap-6">
              <div className="flex-1 space-y-1">
                <span className="text-fs-xs font-semibold uppercase tracking-wider" style={{ color: "var(--admin-text-muted)" }}>
                  المصدر النشط
                </span>
                <div className="flex items-center gap-2">
                  <span
                    className="text-fs-2xl font-bold"
                    style={{ color: sourceColor }}
                  >
                    {source?.toUpperCase() || "—"}
                  </span>
                  <span
                    className="px-2 py-0.5 rounded-full text-fs-xs font-semibold"
                    style={{
                      background: `color-mix(in oklab, ${sourceColor} 15%, transparent)`,
                      color: sourceColor,
                    }}
                  >
                    {sourceLabel}
                  </span>
                </div>
              </div>
              <div className="flex-1 space-y-1">
                <span className="text-fs-xs font-semibold uppercase tracking-wider" style={{ color: "var(--admin-text-muted)" }}>
                  Host الحالي
                </span>
                <div className="flex items-center gap-2">
                  <Server className="h-4 w-4" style={{ color: "var(--admin-text-secondary)" }} />
                  <code
                    className="text-fs-lg font-mono break-all"
                    style={{ color: "var(--admin-text-primary)" }}
                  >
                    {host || "—"}
                  </code>
                </div>
              </div>
            </div>

            <div
              className="rounded-lg border p-4 space-y-3"
              style={{
                background: "var(--admin-bg-input)",
                borderColor: "var(--admin-border)",
              }}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-fs-sm font-semibold" style={{ color: "var(--admin-text-secondary)" }}>
                  متغير البيئة
                </span>
                <code
                  className="px-2 py-1 rounded-md text-fs-xs font-mono"
                  style={{
                    background: "var(--admin-bg-page)",
                    color: "var(--admin-text-primary)",
                    border: "1px solid var(--admin-border)",
                  }}
                >
                  DASHBOARD_DB_SOURCE
                </code>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-fs-sm" style={{ color: "var(--admin-text-muted)" }}>
                  القيمة الحالية:
                </span>
                <code
                  className="px-2 py-1 rounded-md text-fs-sm font-mono font-semibold"
                  style={{
                    background: envVar ? `color-mix(in oklab, ${sourceColor} 12%, transparent)` : "var(--admin-bg-page)",
                    color: envVar ? sourceColor : "var(--admin-text-muted)",
                    border: "1px solid var(--admin-border)",
                  }}
                >
                  {envVar || "غير مضبوط (fallback: ext)"}
                </code>
              </div>
              <p className="text-fs-xs leading-relaxed" style={{ color: "var(--admin-text-muted)" }}>
                {hint}
              </p>
            </div>

            <div className="flex flex-wrap gap-2">
              <a
                href="/mafia911/rls-health"
                className="inline-flex items-center gap-2 h-9 px-3 rounded-lg text-fs-sm font-semibold transition-colors hover:opacity-90"
                style={{
                  background: "var(--admin-bg-input)",
                  color: "var(--admin-text-secondary)",
                  border: "1px solid var(--admin-border)",
                }}
              >
                <ExternalLink className="h-4 w-4" />
                فحص RLS
              </a>
              <a
                href="/mafia911"
                className="inline-flex items-center gap-2 h-9 px-3 rounded-lg text-fs-sm font-semibold transition-colors hover:opacity-90"
                style={{
                  background: "var(--admin-bg-input)",
                  color: "var(--admin-text-secondary)",
                  border: "1px solid var(--admin-border)",
                }}
              >
                العودة للداشبورد
              </a>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
