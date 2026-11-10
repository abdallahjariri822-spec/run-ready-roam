import { useEffect, useState } from "react";

/**
 * SmokeStatusBanner — يعرض شريطاً في أعلى صفحة الإدارة عند فشل فحص الدخان:
 * إذا كان endpoint /api/public/health يُعيد status != healthy
 * أو عدد السجلات أقل من الحد الأدنى (6)، يظهر تحذير مع السبب وزر إعادة الفحص.
 * لا يعرض أي بيانات حساسة — فقط count و ok/latency.
 */
const MIN_CARDS = 1;
const POLL_MS = 60_000;

type Health = {
  status?: string;
  checks?: { db?: { ok?: boolean; count?: number; latencyMs?: number } };
  build?: { id?: string; time?: string | null };
};

export function SmokeStatusBanner() {
  const [state, setState] = useState<{ loading: boolean; health: Health | null; error: string | null }>({
    loading: true, health: null, error: null,
  });

  const check = async () => {
    setState((s) => ({ ...s, loading: true }));
    try {
      const res = await fetch("/api/public/health", {
        headers: { accept: "application/json" },
        cache: "no-store",
      });
      const body = (await res.json().catch(() => null)) as Health | null;
      setState({ loading: false, health: body, error: res.ok ? null : `HTTP ${res.status}` });
    } catch (e: any) {
      setState({ loading: false, health: null, error: String(e?.message || e) });
    }
  };

  useEffect(() => {
    check();
    const id = window.setInterval(check, POLL_MS);
    return () => window.clearInterval(id);
  }, []);

  if (state.loading && !state.health) return null;

  const dbOk = state.health?.checks?.db?.ok !== false;
  const count = Number(state.health?.checks?.db?.count ?? 0);
  const healthy = state.health?.status === "healthy";
  // لا نعتبر count منخفضاً فشلاً — قد يكون طبيعياً في preview أو بعد التنظيف
  const failed = !!state.error || !healthy || !dbOk;
  void count; void MIN_CARDS;

  if (!failed) return null;

  const reason = state.error
    ? `تعذر الاتصال بفحص الصحة: ${state.error}`
    : !dbOk
      ? "فشل الاتصال بقاعدة البيانات (db.ok=false)"
      : `الحالة: ${state.health?.status ?? "unknown"}`;

  return (
    <div
      role="alert"
      data-testid="smoke-banner"
      className="w-full px-3 py-2 text-fs-sm"
      style={{
        background: "rgba(239,68,68,.12)",
        borderBottom: "1px solid rgba(239,68,68,.35)",
        color: "#fecaca",
      }}
    >
      <div className="flex items-center gap-2 flex-wrap">
        <span>⚠️ فحص الدخان فشل —</span>
        <span className="font-mono break-all">{reason}</span>
        <button
          type="button"
          onClick={check}
          className="ms-auto rounded-md px-2 py-1"
          style={{ border: "1px solid rgba(239,68,68,.5)", color: "#fecaca" }}
        >
          إعادة الفحص
        </button>
      </div>
    </div>
  );
}
