import { AdminGuard } from "@/components/admin-guard";
import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useMutation } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { generateSeoFixesFn, type SeoFix } from "@/lib/seo-fixes.functions";

export const Route = createFileRoute("/mafia911/seo-fixes")({
  head: () => ({
    meta: [
      { title: "إصلاحات SEO بالذكاء الاصطناعي" },
      { name: "description", content: "أدخل نتائج تدقيق SEO واحصل على إصلاحات مرتبة حسب الأولوية." },
      { name: "robots", content: "noindex, nofollow" },
    ],
  }),
  component: () => (
    <AdminGuard>
      <SeoFixesPage />
    </AdminGuard>
  ),
});

const PRIORITY_LABEL: Record<SeoFix["priority"], string> = {
  critical: "حرج",
  high: "عالٍ",
  medium: "متوسط",
  low: "منخفض",
};
const PRIORITY_STYLE: Record<SeoFix["priority"], string> = {
  critical: "bg-red-700/20 text-red-300 border-red-700/40",
  high: "bg-red-500/15 text-red-400 border-red-500/30",
  medium: "bg-amber-500/15 text-amber-400 border-amber-500/30",
  low: "bg-emerald-500/15 text-emerald-400 border-emerald-500/30",
};
const LEVEL_LABEL = { low: "منخفض", medium: "متوسط", high: "عالٍ" } as const;

function SeoFixesPage() {
  const generate = useServerFn(generateSeoFixesFn);
  const [findings, setFindings] = useState("");
  const [siteUrl, setSiteUrl] = useState("");

  const mutation = useMutation({
    mutationFn: () =>
      generate({ data: { findings, siteUrl: siteUrl.trim() || undefined } }),
  });

  const result = mutation.data;
  const canSubmit = findings.trim().length >= 10 && !mutation.isPending;

  return (
    <div dir="rtl" className="admin-page">
      <div className="mx-auto max-w-4xl space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h1 className="text-fs-xl font-bold">إصلاحات SEO بالذكاء الاصطناعي</h1>
            <p className="text-fs-xs text-muted-foreground">
              الصق نتائج تدقيق SEO (من Lighthouse أو أي أداة) وسيُولَّد لك قائمة إصلاحات مرتبة حسب الأولوية.
            </p>
          </div>
          <Link to="/mafia911/seo-audits" className="rounded-md border px-3 py-1.5 text-fs-xs hover:bg-accent">
            سجلّ التدقيق
          </Link>
        </div>

        <div className="space-y-2 rounded-md border p-3">
          <input
            value={siteUrl}
            onChange={(e) => setSiteUrl(e.target.value)}
            maxLength={300}
            placeholder="رابط الموقع (اختياري)"
            dir="ltr"
            className="w-full rounded-md border bg-background px-3 py-2 text-fs-xs"
          />
          <textarea
            value={findings}
            onChange={(e) => setFindings(e.target.value)}
            maxLength={20000}
            rows={10}
            placeholder="الصق نتائج التدقيق هنا…"
            className="w-full rounded-md border bg-background px-3 py-2 text-fs-xs"
          />
          <div className="flex items-center justify-between gap-2">
            <span className="text-fs-xs text-muted-foreground">{findings.length} / 20000</span>
            <button
              onClick={() => mutation.mutate()}
              disabled={!canSubmit}
              className="rounded-md border bg-primary px-4 py-1.5 text-fs-xs text-primary-foreground disabled:opacity-50"
            >
              {mutation.isPending ? "جارٍ التحليل…" : "توليد الإصلاحات"}
            </button>
          </div>
        </div>

        {mutation.error ? (
          <div className="rounded-md border border-red-500/40 bg-red-500/10 p-3 text-fs-xs text-red-400">
            {(mutation.error as Error).message === "UNAUTHORIZED_ADMIN"
              ? "انتهت الجلسة، سجّل الدخول مجدداً."
              : (mutation.error as Error).message}
          </div>
        ) : null}

        {result ? (
          <div className="space-y-3">
            <div className="rounded-md border bg-muted/30 p-3 text-fs-xs">{result.summary}</div>
            <h2 className="text-fs-lg font-bold">الإصلاحات ({result.fixes.length})</h2>
            {result.fixes.map((f, i) => (
              <div key={i} className="space-y-2 rounded-md border p-3 text-fs-xs">
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded border px-2 py-0.5 ${PRIORITY_STYLE[f.priority]}`}>
                    {PRIORITY_LABEL[f.priority]}
                  </span>
                  <span className="font-bold">
                    {i + 1}. {f.title}
                  </span>
                  <span className="text-muted-foreground">{f.category}</span>
                </div>
                <p>
                  <b>المشكلة: </b>
                  {f.problem}
                </p>
                <p className="whitespace-pre-wrap">
                  <b>الإصلاح: </b>
                  {f.fix}
                </p>
                <p className="text-muted-foreground">
                  الجهد: {LEVEL_LABEL[f.effort]} · الأثر: {LEVEL_LABEL[f.impact]}
                </p>
              </div>
            ))}
          </div>
        ) : null}
      </div>
    </div>
  );
}
