import { useEffect, useState } from "react";
import { Sparkles, RefreshCw } from "lucide-react";

type Props = {
  createdAt?: string | null;
  activityAt?: string | null;
  /** نافذة "جديد/محدَّث" بالثواني (افتراضي 90s). */
  windowSec?: number;
  className?: string;
};

/**
 * شارة صغيرة تظهر بجانب العنصر عندما يكون تسجيلًا حديثًا أو تحديثًا حديثًا.
 * - "جديد" لو created_at ضمن النافذة.
 * - "محدَّث" لو admin_activity_at ضمن النافذة و created_at أقدم.
 * تختفي تلقائيًا بعد انقضاء النافذة.
 */
export function RecentBadge({ createdAt, activityAt, windowSec = 90, className }: Props) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 5000);
    return () => clearInterval(id);
  }, []);

  const now = Date.now();
  const c = createdAt ? Date.parse(createdAt) : 0;
  const a = activityAt ? Date.parse(activityAt) : c;
  const latest = Math.max(c || 0, a || 0);
  if (!latest) return null;
  const ageSec = (now - latest) / 1000;
  if (ageSec < 0 || ageSec > windowSec) return null;

  const isNew = c && now - c <= windowSec * 1000;
  const label = isNew ? "جديد" : "محدَّث";
  const color = isNew ? "var(--admin-success-text)" : "var(--admin-info-text)";
  const Icon = isNew ? Sparkles : RefreshCw;

  return (
    <span
      className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full text-fs-2xs font-bold shrink-0 ${className ?? ""}`}
      style={{
        background: `linear-gradient(135deg, ${color}, color-mix(in oklab, ${color} 70%, #000 15%))`,
        color: "#fff",
        boxShadow: `0 0 0 1px color-mix(in oklab, ${color} 55%, transparent), 0 0 10px ${color}66`,
        animation: "recent-pulse 1.4s ease-in-out infinite",
      }}
      aria-label={label}
      title={label}
    >
      <Icon className="h-2.5 w-2.5" strokeWidth={2.5} />
      {label}
    </span>
  );
}
