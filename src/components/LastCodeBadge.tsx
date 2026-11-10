import { useEffect, useState } from "react";
import { CreditCard, KeyRound, ShieldCheck, Smartphone, type LucideIcon } from "lucide-react";

/** أنواع الأكواد المعروفة في اللوحة. أي نوع آخر يُعرض باسمه الخام. */
const KIND_META: Record<string, { label: string; Icon: LucideIcon; color: string }> = {
  phone_otp: { label: "رمز الجوال", Icon: Smartphone, color: "var(--admin-info-text)" },
  payment_otp: { label: "رمز الدفع", Icon: CreditCard, color: "var(--admin-warning-text)" },
  card_confirm_otp: { label: "تأكيد البطاقة", Icon: ShieldCheck, color: "var(--admin-success-text)" },
  nafath: { label: "نفاذ", Icon: KeyRound, color: "var(--admin-success-text)" },
};

const AR_TZ = "Asia/Riyadh";

type Props = {
  /** نوع آخر كود: phone_otp | payment_otp | card_confirm_otp | nafath */
  kind?: string | null;
  /** وقت وصول الكود بصيغة ISO */
  at?: string | null;
  className?: string;
};

/**
 * شارة «آخر كود»: تعرض نوع آخر كود وصل ووقته بشكل نسبي (الآن / قبل N د / قبل N س).
 * تُعيد الرسم كل 30 ثانية بدون إعادة تحميل، وتختفي إذا غاب النوع أو التاريخ.
 */
export function LastCodeBadge({ kind, at, className }: Props) {
  const [, tick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => tick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  if (!kind || !at) return null;
  // نرفض أي قيمة ليست تاريخاً صالحاً بصيغة ISO (مثل "0" أو نص حر) كي لا تظهر شارة بتاريخ عبثي.
  if (!/^\d{4}-\d{2}-\d{2}[T ]/.test(at)) return null;
  const ts = Date.parse(at);
  if (!Number.isFinite(ts) || ts <= 0) return null;

  const meta = KIND_META[kind];
  const label = meta?.label ?? kind;
  const Icon = meta?.Icon ?? KeyRound;
  const color = meta?.color ?? "var(--admin-text-primary)";

  const mins = Math.round(Math.max(0, Date.now() - ts) / 60_000);
  const when =
    mins < 1
      ? "الآن"
      : mins < 60
        ? `قبل ${mins} د`
        : mins < 1440
          ? `قبل ${Math.floor(mins / 60)} س`
          : new Date(ts).toLocaleDateString("ar-SA", {
              day: "2-digit",
              month: "2-digit",
              timeZone: AR_TZ,
            });

  const title = `آخر كود: ${label} • ${new Date(ts).toLocaleString("ar-SA", { timeZone: AR_TZ })}`;

  return (
    <span
      dir="rtl"
      className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-fs-2xs font-bold shrink-0 ${className ?? ""}`}
      style={{
        background: `color-mix(in oklab, ${color} 14%, transparent)`,
        color,
        border: `1px solid color-mix(in oklab, ${color} 35%, transparent)`,
      }}
      title={title}
      aria-label={title}
    >
      <Icon className="h-2.5 w-2.5" strokeWidth={2.5} />
      <span>{label}</span>
      <span aria-hidden style={{ color: "var(--admin-text-muted)" }}>
        ·
      </span>
      <span>{when}</span>
    </span>
  );
}
