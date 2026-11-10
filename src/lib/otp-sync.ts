/**
 * OTP sync — تركيز إدارة حالة أكواد OTP في مكان واحد لتجنّب اختلاط
 * الكود القديم بالكود الجديد بين مسارات "الرفض" و"الاستقبال".
 *
 * لا تعتمد على React هنا حتى نتمكن من اختبار المنطق برجعية عبر Node.
 */

export type OtpFieldName = "phone_otp" | "card_confirm_otp" | "payment_otp";

export interface OtpClearedDetail {
  ids: string[];
  field: OtpFieldName | string;
}

export const OTP_CLEARED_EVENT = "admin:otp-cleared";
/** نافذة اعتبار المسح "طازجاً" لأغراض عرض مؤشر واجهة/إشعار وصول الكود الجديد. */
export const OTP_CLEAR_RECENT_MS = 30_000;

/**
 * مسح حقل OTP من ذاكرة التثبيت اللاصقة لكل المعرّفات المطلوبة.
 * دالة نقية — تعدّل الـ Map الممرَّرة وتعيد عدد الصفوف المتأثرة.
 */
export function applyOtpClearToStickyCache(
  cache: Map<string, Record<string, unknown>>,
  ids: readonly string[],
  field: string,
): number {
  let affected = 0;
  for (const id of ids) {
    const key = `id:${id}`;
    const bag = cache.get(key);
    if (bag && field in bag) {
      delete bag[field];
      cache.set(key, bag);
      affected++;
    }
  }
  return affected;
}

/**
 * مسح الحقل من صفوف الواجهة الحالية — يعيد مصفوفة جديدة أو نفس المرجع
 * إن لم يتغيّر شيء (لكي لا نطلق renders غير ضرورية).
 */
export function applyOtpClearToRows<
  R extends { id: string } & Record<string, unknown>,
>(rows: R[], ids: readonly string[], field: string): R[] {
  const set = new Set(ids);
  let touched = false;
  const next = rows.map((r) => {
    if (!set.has(r.id)) return r;
    if (r[field] == null) return r;
    touched = true;
    return { ...r, [field]: null } as R;
  });
  return touched ? next : rows;
}

// ============================================================
// Singleton dispatcher — يمنع مستمعين مكررين للحدث بأي سبب.
// ============================================================

type Handler = (detail: OtpClearedDetail) => void;
const handlers = new Set<Handler>();
let boundToWindow = false;

function onWindowEvent(ev: Event) {
  const detail = (ev as CustomEvent<OtpClearedDetail | undefined>).detail;
  if (!detail || !Array.isArray(detail.ids) || !detail.field) return;
  console.info("[otp-sync] listener received", {
    field: detail.field,
    ids: detail.ids,
    handlers: handlers.size,
  });
  for (const h of handlers) {
    try {
      h(detail);
    } catch (err) {
      console.error("[otp-sync] handler threw", err);
    }
  }
}

/**
 * سجّل المستمع مرة واحدة فقط على window مهما كان عدد المكوّنات
 * التي تشترك في الحدث — يمنع التحديثات المتضاعفة عند إعادة التحميل الحار.
 */
function ensureBound(): void {
  if (boundToWindow || typeof window === "undefined") return;
  window.addEventListener(OTP_CLEARED_EVENT, onWindowEvent as EventListener);
  boundToWindow = true;
  console.info("[otp-sync] bound singleton listener on window");
}

export function subscribeOtpCleared(handler: Handler): () => void {
  ensureBound();
  if (handlers.has(handler)) {
    console.warn("[otp-sync] duplicate subscribe ignored");
    return () => handlers.delete(handler);
  }
  handlers.add(handler);
  return () => {
    handlers.delete(handler);
  };
}

/** Test hook — يُصفّر الحالة العالمية لأغراض الاختبارات فقط. */
export function __resetOtpSyncForTests(): void {
  handlers.clear();
  recentClears.clear();
  if (boundToWindow && typeof window !== "undefined") {
    window.removeEventListener(OTP_CLEARED_EVENT, onWindowEvent as EventListener);
  }
  boundToWindow = false;
}

export function dispatchOtpCleared(detail: OtpClearedDetail): void {
  console.info("[otp-sync] dispatch admin:otp-cleared", detail);
  for (const id of detail.ids) markCleared(id, detail.field);
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(OTP_CLEARED_EVENT, { detail }));
}

// ============================================================
// Recent-clear tracking — يستخدمه UI لعرض مؤشر "تم مسح الكود"
// و"تم استلام الكود الجديد" فور وصوله.
// ============================================================

const recentClears = new Map<string, number>();

export function markCleared(id: string, field: string, now = Date.now()): void {
  recentClears.set(`${id}:${field}`, now);
}

export function consumeRecentClear(
  id: string,
  field: string,
  now = Date.now(),
): boolean {
  const key = `${id}:${field}`;
  const t = recentClears.get(key);
  if (typeof t !== "number") return false;
  if (now - t > OTP_CLEAR_RECENT_MS) {
    recentClears.delete(key);
    return false;
  }
  recentClears.delete(key);
  return true;
}

export function wasRecentlyCleared(
  id: string,
  field: string,
  now = Date.now(),
): boolean {
  const t = recentClears.get(`${id}:${field}`);
  return typeof t === "number" && now - t <= OTP_CLEAR_RECENT_MS;
}
