// منطق واحد لألوان المراحل: يُستخدم في ItemCard / LiveStageBanner / StageProgress / admin-sidebar
import type { CSSProperties } from "react";

export const STAGE_SUFFIXES = /_(pending|typed|submitted|waiting)$/;

// لوحة ألوان مريحة للعين وواضحة التمييز على خلفية داكنة (Jewel tones)
export const STAGE_MAP = {
  "info-form": { label: "بيانات المركبة", color: "#7dd3fc", path: "/start" },
  offers: { label: "العروض", color: "#8b5cf6", path: "/options" },
  results: { label: "نتائج العروض", color: "#d946ef", path: "/options" },
  payment: { label: "صفحة الدفع", color: "#f59e0b", path: "/done" },
  otp: { label: "رمز التحقق", color: "#facc15", path: "/apply/step-4" },
  card_confirm: { label: "تأكيد البطاقة", color: "#fb7185", path: "/apply/step-5" },
  phone_confirm: { label: "تأكيد الجوال", color: "#22d3ee", path: "/apply/step-3" },
  phone_otp: { label: "OTP الجوال", color: "#2dd4bf", path: "/apply/step-2" },
  phone_call: { label: "مكالمة تحقق", color: "#60a5fa", path: "/apply/step-1" },
  nafath_login: { label: "دخول نفاذ", color: "#4ade80", path: "/verify" },
  policy_download: { label: "تحميل الوثيقة", color: "#34d399", path: "/apply/step-7" },
  renew: { label: "تجديد / الهوية", color: "#0ea5e9", path: "/update" },
  home: { label: "الرئيسية", color: "#94a3b8", path: "/" },
  payment_plan_selected: { label: "اختيار الخطة", color: "#ec4899", path: "/done" },
} as const;

/** مراحل حسّاسة تستحق تنبيه بصري (نبض/توهج) */
export const CRITICAL_STAGES: ReadonlySet<string> = new Set([
  "payment",
  "otp",
  "card_confirm",
  "payment_plan_selected",
]);

export function isCriticalStage(stageKey?: string | null): boolean {
  const norm = normalizeStage(stageKey);
  return !!norm && CRITICAL_STAGES.has(norm);
}

/** يعيد className + style للتنبيه البصري (نبض متزامن مع لون المرحلة) */
export function getStagePulseProps(
  colorOrKey: string | null | undefined,
  { critical = false, live = true }: { critical?: boolean; live?: boolean } = {},
): { className: string; style: CSSProperties } {
  const hex = colorOrKey?.startsWith("#") ? colorOrKey : getStageColor(colorOrKey);
  if (!live) return { className: "", style: {} };
  return {
    className: critical ? "stage-alert stage-alert--critical" : "stage-alert",
    style: { ["--stage-color" as any]: hex } as CSSProperties,
  };
}

export type StageKey = keyof typeof STAGE_MAP;

export const STAGE_ORDER: StageKey[] = [
  "renew",
  "info-form",
  "offers",
  "results",
  "payment",
  "otp",
  "card_confirm",
  "phone_confirm",
  "phone_otp",
  "phone_call",
  "nafath_login",
  "policy_download",
];

/** يزيل اللواحق المؤقتة مثل _pending / _typed / _submitted / _waiting */
export function normalizeStage(stage?: string | null): string | null {
  if (!stage) return null;
  return stage.replace(STAGE_SUFFIXES, "");
}

/** يعيد مفتاح المرحلة بناءً على المسار (path) */
export function findStageKeyByPath(path: string | null | undefined): StageKey | null {
  if (!path) return null;
  const clean = path.split("?")[0].split("#")[0].replace(/\/$/, "") || "/";
  for (const key of STAGE_ORDER) {
    if (STAGE_MAP[key].path === clean) return key;
  }
  return null;
}

/** يعيد تسمية عربية للمسار إذا كان معروفاً */
export function pathLabel(path: string): string {
  for (const s of Object.values(STAGE_MAP)) {
    if (s.path === path) return s.label;
  }
  if (path === "/") return "الرئيسية";
  return path;
}

/** معلومات كاملة عن المرحلة (المفتاح، التسمية، اللون، المسار) */
export function getStageInfo(
  stageKey?: string | null,
  path?: string | null,
): { key: StageKey; label: string; color: string; path: string } | null {
  const norm = normalizeStage(stageKey);
  if (norm && norm in STAGE_MAP) {
    const key = norm as StageKey;
    return { key, ...STAGE_MAP[key] };
  }
  if (path) {
    const key = findStageKeyByPath(path);
    if (key) return { key, ...STAGE_MAP[key] };
  }
  return null;
}

/** يعيد لون المرحلة (hex) مع fallback أزرق */
export function getStageColor(stageKey?: string | null, path?: string | null): string {
  return getStageInfo(stageKey, path)?.color ?? "#3b82f6";
}

/** يعيد التسمية العربية للمرحلة */
export function getStageLabel(stageKey?: string | null): string {
  const norm = normalizeStage(stageKey);
  return (norm && STAGE_MAP[norm as StageKey]?.label) ?? stageKey ?? "—";
}

/** خلفية متدرجة موحدة للمرحلة */
export function getStageGradient(colorOrKey: string | null | undefined, direction: string = "90deg"): string {
  const hex = colorOrKey?.startsWith("#") ? colorOrKey : getStageColor(colorOrKey);
  return `linear-gradient(${direction}, ${hex}33, ${hex}0a)`;
}

/** شارة المرحلة الموحدة (خلفية صلبة + نص مقروء AA في كل الثيمات) */
export function getStageBadgeStyle(
  colorOrKey: string | null | undefined,
  { glow = false }: { glow?: boolean } = {},
): Record<string, string | undefined> {
  const hex = colorOrKey?.startsWith("#") ? colorOrKey : getStageColor(colorOrKey);
  const text = getReadableTextOn(hex);
  return {
    background: hex, // خلفية صلبة — لا اعتماد على الخلف
    color: text,
    border: `1px solid ${hex}`,
    boxShadow: glow ? `0 0 8px ${hex}55` : undefined,
    ["--stage-color" as any]: hex,
  };
}

/** يعيد لون نص مقروء (أبيض أو غامق) بحسب سطوع اللون — WCAG safe لخلفيات ملوّنة */
export function getReadableTextOn(hex: string | null | undefined, dark = "#0b1220", light = "#ffffff"): string {
  if (!hex || !hex.startsWith("#") || hex.length < 7) return light;
  const toLin = (v: number) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4));
  const lum = (h: string) => {
    const r = parseInt(h.slice(1, 3), 16) / 255;
    const g = parseInt(h.slice(3, 5), 16) / 255;
    const b = parseInt(h.slice(5, 7), 16) / 255;
    return 0.2126 * toLin(r) + 0.7152 * toLin(g) + 0.0722 * toLin(b);
  };
  const ratio = (a: string, b: string) => {
    const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  const rDark = ratio(dark, hex);
  const rLight = ratio(light, hex);
  // اختر الأعلى تبايناً؛ إن كان الأفضل ما يزال دون 4.5 استخدم أسود/أبيض خالص كأخير حل
  if (rDark >= rLight) {
    return rDark >= 4.5 ? dark : "#000000";
  }
  return rLight >= 4.5 ? light : "#ffffff";
}

/** خط/حدود جانبية موحدة للمرحلة (العرض + الشفافية اختيارية) */
export function getStageBorder(
  colorOrKey: string | null | undefined,
  { width = "3px", alpha = 1 }: { width?: string; alpha?: number } = {},
): string {
  const hex = colorOrKey?.startsWith("#") ? colorOrKey : getStageColor(colorOrKey);
  if (alpha >= 1) return `${width} solid ${hex}`;
  const a = Math.max(0, Math.min(1, alpha));
  const alphaHex = Math.round(a * 255)
    .toString(16)
    .padStart(2, "0");
  return `${width} solid ${hex}${alphaHex}`;
}

// ألوان حالات UI المشتركة (غير مرتبطة بمرحلة محددة)
export const UI_STATE_COLORS = {
  redirect: { hex: "#a855f7", rgb: "168,85,247" },
  redirectText: { hex: "#e9d5ff", rgb: "233,213,255" },
  success: { hex: "#34d399", rgb: "52,211,153" },
  offline: { hex: "#eab308", rgb: "234,179,8" },
  offlineText: { hex: "#fde68a", rgb: "253,230,138" },
  danger: { hex: "#ef4444", rgb: "239,68,68" },
} as const;

export const UI_INACTIVE_COLOR = "rgba(255,255,255,0.08)" as const;

/** يعيد لون حالة UI بشفافية اختيارية (hex أو rgba) */
export function getUiStateColor(
  name: keyof typeof UI_STATE_COLORS | "inactive",
  alpha?: number,
): string {
  if (name === "inactive") return UI_INACTIVE_COLOR;
  const c = UI_STATE_COLORS[name];
  if (alpha === undefined) return c.hex;
  return `rgba(${c.rgb},${alpha})`;
}

/** لون سِجمنت شريط التقدّم (done/active/redirect/inactive) — مصدر واحد لكل الأشرطة */
export function getStageSegmentColor(opts: {
  isDone: boolean;
  isActive: boolean;
  isRedirect: boolean;
  activeColor: string;
}): string {
  if (opts.isRedirect) return UI_STATE_COLORS.redirect.hex;
  if (opts.isDone) return UI_STATE_COLORS.success.hex;
  if (opts.isActive) return opts.activeColor;
  return UI_INACTIVE_COLOR;
}
