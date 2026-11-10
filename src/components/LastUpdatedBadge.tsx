import { useEffect, useRef, useState } from "react";
import { Clock, Radio } from "lucide-react";

const AR_TZ = "Asia/Riyadh";

type Props = {
  /** ISO timestamps to consider; the latest valid one is used. */
  timestamps: Array<string | null | undefined>;
  /** Duration in ms to show the live-pulse state after a change (default 8s). */
  pulseMs?: number;
  className?: string;
};

function parseIso(v: string | null | undefined): number {
  if (!v || typeof v !== "string") return 0;
  if (!/^\d{4}-\d{2}-\d{2}[T ]/.test(v)) return 0;
  const t = Date.parse(v);
  return Number.isFinite(t) && t > 0 ? t : 0;
}

function formatRelative(ms: number): string {
  const mins = Math.round(ms / 60_000);
  if (mins < 1) return "الآن";
  if (mins < 60) return `قبل ${mins} د`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `قبل ${hrs} س`;
  const days = Math.floor(hrs / 24);
  return `قبل ${days} ي`;
}

/**
 * شارة «آخر تحديث» دائمة الظهور:
 * - تعرض الوقت النسبي لآخر نشاط على التسجيل (created/admin_activity/redirect/last_code).
 * - عند تغيّر الوقت (تحديث Realtime) تُومض لبضع ثوانٍ كمؤشر نشاط مباشر واضح.
 * - تعيد الرسم كل 30 ثانية لتحديث الوقت النسبي بدون إعادة تحميل.
 */
export function LastUpdatedBadge({ timestamps, pulseMs = 8000, className }: Props) {
  const latest = timestamps.reduce((max, v) => {
    const t = parseIso(v);
    return t > max ? t : max;
  }, 0);

  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const prevRef = useRef(latest);
  const [pulseUntil, setPulseUntil] = useState(0);
  useEffect(() => {
    if (latest && latest !== prevRef.current) {
      prevRef.current = latest;
      setPulseUntil(Date.now() + pulseMs);
      const id = setTimeout(() => setPulseUntil(0), pulseMs);
      return () => clearTimeout(id);
    }
  }, [latest, pulseMs]);

  if (!latest) return null;

  const now = Date.now();
  const live = now < pulseUntil;
  const ageMs = Math.max(0, now - latest);
  const label = formatRelative(ageMs);
  const color = live ? "var(--admin-success-text)" : "var(--admin-text-muted)";
  const Icon = live ? Radio : Clock;
  const title = `آخر تحديث: ${new Date(latest).toLocaleString("ar-SA", { timeZone: AR_TZ })}${live ? " • مباشر الآن" : ""}`;

  return (
    <span
      dir="rtl"
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-fs-2xs font-bold shrink-0 ${className ?? ""}`}
      style={{
        background: live
          ? `color-mix(in oklab, ${color} 18%, transparent)`
          : "var(--admin-bg-input)",
        color,
        border: `1px solid color-mix(in oklab, ${color} ${live ? 55 : 30}%, transparent)`,
        boxShadow: live
          ? `0 0 0 1px color-mix(in oklab, ${color} 55%, transparent), 0 0 10px color-mix(in oklab, ${color} 45%, transparent)`
          : undefined,
        animation: live ? "recent-pulse 1.4s ease-in-out infinite" : undefined,
      }}
      title={title}
      aria-label={title}
      aria-live={live ? "polite" : undefined}
    >
      <Icon className="h-2.5 w-2.5" strokeWidth={2.5} />
      <span>{live ? "مباشر" : "آخر تحديث"}</span>
      <span aria-hidden style={{ color: "var(--admin-text-muted)" }}>·</span>
      <span>{label}</span>
    </span>
  );
}
