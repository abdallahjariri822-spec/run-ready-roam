import { useEffect, useState } from "react";
import { adminQualityMetricsFn } from "@/lib/admin-quality.functions";
import { AlertTriangle } from "lucide-react";
import { Link } from "@tanstack/react-router";

/**
 * تنبيه صغير أعلى الداشبورد يظهر فقط إذا كانت نسبة visitor_ip الفارغة > 50%
 * خلال آخر 24 ساعة (وبحد أدنى 5 تسجيلات). يفحص مرة كل 5 دقائق.
 */
export function EmptyIpWarning() {
  const [ratio, setRatio] = useState<number | null>(null);
  const [total, setTotal] = useState(0);
  const [dismissed, setDismissed] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined") {
      setDismissed(sessionStorage.getItem("admin:emptyIpDismissed") === "1");
    }
    let alive = true;
    async function load() {
      try {
        const m = await adminQualityMetricsFn();
        if (!alive) return;
        setRatio(m.visitorIp.ratio);
        setTotal(m.visitorIp.total);
      } catch { /* ignore */ }
    }
    load();
    const t = setInterval(load, 5 * 60_000);
    return () => { alive = false; clearInterval(t); };
  }, []);

  if (dismissed || ratio === null || total < 5 || ratio <= 0.5) return null;
  const pct = Math.round(ratio * 100);
  return (
    <div className="mx-3 my-2 rounded-md border border-amber-500/30 bg-amber-500/10 p-2 text-fs-sm flex items-start gap-2">
      <AlertTriangle className="h-4 w-4 mt-0.5 text-amber-600 shrink-0" />
      <div className="flex-1">
        <strong>visitor_ip فارغ في {pct}%</strong> من تسجيلات آخر 24 ساعة.
        فعّل قراءة <code>x-forwarded-for</code> في موقع التسجيل — راجع{" "}
        <Link to="/mafia911/quality" className="underline">جودة البيانات</Link>.
      </div>
      <button
        onClick={() => {
          sessionStorage.setItem("admin:emptyIpDismissed", "1");
          setDismissed(true);
        }}
        className="text-fs-xs underline opacity-70 hover:opacity-100"
      >
        إخفاء
      </button>
    </div>
  );
}
