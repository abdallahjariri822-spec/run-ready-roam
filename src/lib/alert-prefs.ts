// Per-event sound preferences for the admin dashboard.
// Stored in localStorage so admins can mute individual event categories
// without disabling the master "sound" toggle.

export type AlertKind =
  | "newCustomer"
  | "payment"
  | "card"
  | "nafath"
  | "stage"
  | "cardComplete";

export const ALERT_KINDS: { key: AlertKind; label: string; desc: string }[] = [
  { key: "newCustomer", label: "عميل جديد", desc: "أول ظهور لتسجيل جديد" },
  { key: "payment", label: "بدء/نتيجة الدفع", desc: "ضغط زر ادفع أو نجاح/فشل الدفع" },
  { key: "card", label: "بطاقة جديدة", desc: "إدخال أو إعادة إدخال بطاقة" },
  { key: "cardComplete", label: "اكتمال بيانات البطاقة", desc: "PAN + انتهاء + CVV صالح" },
  { key: "nafath", label: "دخول نفاذ", desc: "أرسل العميل بيانات نفاذ" },
  { key: "stage", label: "تقدم المرحلة", desc: "تنقّل العميل بين المراحل" },
];

const KEY = "admin_alert_prefs_v1";

export type AlertPrefs = Record<AlertKind, boolean>;

export const DEFAULT_PREFS: AlertPrefs = {
  newCustomer: true,
  payment: true,
  card: true,
  cardComplete: true,
  nafath: true,
  stage: true,
};

export function loadAlertPrefs(): AlertPrefs {
  if (typeof window === "undefined") return { ...DEFAULT_PREFS };
  try {
    const raw = window.localStorage.getItem(KEY);
    if (!raw) return { ...DEFAULT_PREFS };
    const parsed = JSON.parse(raw) as Partial<AlertPrefs>;
    return { ...DEFAULT_PREFS, ...parsed };
  } catch {
    return { ...DEFAULT_PREFS };
  }
}

export function saveAlertPrefs(p: AlertPrefs): void {
  if (typeof window === "undefined") return;
  try { window.localStorage.setItem(KEY, JSON.stringify(p)); } catch { /* ignore */ }
}
