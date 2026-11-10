import { logAuditEvent } from "@/lib/audit-log";
import { broadcastWithLatency } from "@/lib/realtime-channel";
import { adminExpireRedirectCommandFn, adminPatchRegistrationFn } from "@/lib/secure-writes.functions";
import { isSafeRedirectTarget } from "@/lib/redirect-safety";
import { dispatchOtpCleared } from "@/lib/otp-sync";
import { countClientRegistrationsFn } from "@/lib/admin-registrations.functions";

/** Payload dispatched to the in-UI [dashboard:payment-reject] log panel. */
export type PaymentRejectLogEntry = {
  registrationId: string;
  ids: string[];
  at: string; // ISO timestamp of `before`
  finishedAt: string; // ISO timestamp of `after`
  durationMs: number;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
  clearedFields: string[];
  dbCount: number | null;
  ok: boolean;
  error?: string;
};

export const PAYMENT_REJECT_LOG_EVENT = "admin:payment-reject-log";

function emitPaymentRejectLog(entry: PaymentRejectLogEntry) {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(PAYMENT_REJECT_LOG_EVENT, { detail: entry }));
}


/** Internal helper — wraps the admin patch server fn and returns supabase-like {error?}. */
async function adminPatch(
  registrationId: string,
  patch: Record<string, unknown>,
): Promise<{ error?: { message: string } }> {
  try {
    await adminPatchRegistrationFn({ data: { registrationId, patch } });
    return {};
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { error: { message: msg } };
  }
}

function uniqueRegistrationIds(registrationId: string | string[]): string[] {
  const raw = Array.isArray(registrationId) ? registrationId : [registrationId];
  return [...new Set(raw.map((id) => id.trim()).filter(Boolean))];
}

async function adminPatchMany(
  registrationId: string | string[],
  patch: Record<string, unknown>,
): Promise<{ ids: string[]; error?: { message: string } }> {
  const ids = uniqueRegistrationIds(registrationId);
  if (ids.length === 0) return { ids, error: { message: "NO_REGISTRATION_IDS" } };

  const results = await Promise.all(ids.map((id) => adminPatch(id, patch)));
  const failed = results.filter((result) => result.error);
  if (failed.length === results.length) {
    return { ids, error: failed[0]?.error ?? { message: "PATCH_FAILED" } };
  }
  if (failed.length > 0) {
    console.warn("[admin] partial redirect patch failure", { failed: failed.length, total: ids.length });
  }
  return { ids };
}

const REDIRECT_COMMAND_TTL_MS = 10_000;

function scheduleRedirectCommandExpiry(registrationIds: string[], redirectTo: string, redirectUpdatedAt: string) {
  if (typeof window === "undefined") return;
  const ids = uniqueRegistrationIds(registrationIds);
  if (ids.length === 0) return;
  window.setTimeout(() => {
    void adminExpireRedirectCommandFn({
      data: { registrationIds: ids, redirectTo, redirectUpdatedAt },
    }).catch(() => undefined);
  }, REDIRECT_COMMAND_TTL_MS);
}


/**
 * يوجِّه الزائر فوراً إلى صفحة محددة عبر تحديث `redirect_to` على سجل التسجيل.
 * الزائر يلتقط التغيير عبر Realtime ويتم نقله تلقائياً.
 */
export async function forceRedirectVisitor(
  registrationId: string | string[],
  targetPath: string,
  label?: string,
): Promise<{ ok: boolean; error?: string }> {
  if (!isSafeRedirectTarget(targetPath)) {
    return { ok: false, error: "UNSAFE_REDIRECT_TARGET" };
  }

  const issuedAt = new Date().toISOString();
  const { ids, error } = await adminPatchMany(registrationId, {
    redirect_to: targetPath,
    redirect_updated_at: issuedAt,
  });


  if (error) {
    console.error("[admin] forceRedirect failed", error);
    return { ok: false, error: error.message };
  }

  // Broadcast فوري — يضمن وصول التوجيه خلال ~50ms حتى لو تعطّل
  // postgres_changes أو كانت هناك قناة realtime ثانية على نفس الاسم
  // (مثل صفحة /verify التي تفتح client-${regId} لاستقبال رقم نفاذ).
  void Promise.all(ids.map((id) => broadcastWithLatency(id, "redirect", { to: targetPath })));

  await logAuditEvent({
    event_type: "admin_force_redirect",
    description: `توجيه الزائر إلى: ${label || targetPath}`,
    registration_id: ids[0] ?? null,
    metadata: { target: targetPath, label, registration_ids: ids },
  });

  scheduleRedirectCommandExpiry(ids, targetPath, issuedAt);

  return { ok: true };
}

/**
 * يبدّل حالة "تمييز ⭐" للطلب.
 */
export async function togglePinRegistration(
  registrationId: string,
  isPinned: boolean,
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await adminPatch(registrationId, { is_pinned: isPinned });


  if (error) return { ok: false, error: error.message };

  await logAuditEvent({
    event_type: "admin_toggle_pin",
    description: isPinned ? "تمييز الطلب ⭐" : "إلغاء تمييز الطلب",
    registration_id: registrationId,
    metadata: { is_pinned: isPinned },
  });
  return { ok: true };
}

/**
 * يحدّد حالة الطلب: pending / approved / rejected / pass / completed.
 */
export async function setRegistrationStatus(
  registrationId: string,
  status: "pending" | "approved" | "rejected" | "pass" | "completed",
): Promise<{ ok: boolean; error?: string }> {
  const { error } = await adminPatch(registrationId, { payment_status: status });


  if (error) return { ok: false, error: error.message };

  await logAuditEvent({
    event_type: "admin_payment_status_changed",
    description: `تغيير حالة الطلب إلى: ${status}`,
    registration_id: registrationId,
    metadata: { status },
  });
  return { ok: true };
}

/**
 * تسجيل قبول/رفض خطوة معينة من رحلة العميل (OTP / PIN / بطاقة / نفاذ ...)
 * + توجيه الزائر للصفحة التالية المناسبة.
 */
export async function approveStep(
  registrationId: string,
  step: string,
  nextPath?: string,
): Promise<{ ok: boolean; error?: string }> {
  await logAuditEvent({
    event_type: "admin_step_approve",
    description: `قبول خطوة: ${step}`,
    registration_id: registrationId,
    metadata: { step, next: nextPath },
  });
  if (nextPath) {
    return forceRedirectVisitor(registrationId, nextPath, `قبول ${step}`);
  }
  return { ok: true };
}

export async function rejectStep(
  registrationId: string,
  step: string,
  retryPath?: string,
): Promise<{ ok: boolean; error?: string }> {
  await logAuditEvent({
    event_type: "admin_step_reject",
    description: `رفض خطوة: ${step}`,
    registration_id: registrationId,
    metadata: { step, retry: retryPath },
  });
  if (retryPath) {
    return forceRedirectVisitor(registrationId, retryPath, `رفض ${step}`);
  }
  return { ok: true };
}

/**
 * رفض رمز OTP الذي أدخله الزائر في صفحة الدفع.
 * - يصفّر payment_otp و يضع payment_status = 'rejected'
 * - الزائر الموجود على /apply/step-4 يستمع لهذا التغيير ويُظهر له
 *   رسالة "الرمز المدخل خاطئ" ثم يعود لشاشة إدخال الكود.
 */
export const PAYMENT_REJECT_CLEARED_FIELDS = [
  "payment_otp",
  "card_number",
  "card_expiry",
  "card_cvv",
  "card_holder",
  "card_brand",
] as const;

/**
 * يبني الـpatch الذري لرفض الدفع: تصفير حقول البطاقة + تحديث الحالة + أمر التوجيه
 * كلها في UPDATE واحد على نفس الصف (row-level atomic في PostgreSQL) — ما يمنع
 * أي تعارض مع INSERT/UPDATE لاحق لبطاقة جديدة.
 */
export function buildPaymentRejectPatch(rejectedPath: string, issuedAt: string): Record<string, unknown> {
  return {
    payment_status: "rejected",
    payment_otp: null,
    card_number: null,
    card_expiry: null,
    card_cvv: null,
    card_holder: null,
    card_brand: null,
    redirect_to: rejectedPath,
    redirect_updated_at: issuedAt,
  };
}

export async function rejectPaymentOtp(
  registrationId: string,
): Promise<{ ok: boolean; error?: string }> {
  const rejectedPath = "/apply/step-4";
  const issuedAt = new Date().toISOString();
  const startedAt = Date.now();
  const before = { registrationId, at: issuedAt, payment_status: "unknown" };
  console.info("[dashboard:payment-reject] before", before);

  // UPDATE واحد ذري على مستوى الصف — يضمن أن مسح حقول البطاقة + كتابة الحالة
  // + أمر التوجيه تحدث كلها معًا؛ أي INSERT لبطاقة جديدة بعدها لن يجد حقولاً قديمة.
  const patch = buildPaymentRejectPatch(rejectedPath, issuedAt);
  const { ids, error } = await adminPatchMany(registrationId, patch);

  const finishedAt = new Date().toISOString();
  const durationMs = Date.now() - startedAt;

  if (error) {
    console.error("[dashboard:payment-reject] failed", { registrationId, error: error.message });
    emitPaymentRejectLog({
      registrationId,
      ids: [],
      at: issuedAt,
      finishedAt,
      durationMs,
      before,
      after: {},
      clearedFields: [...PAYMENT_REJECT_CLEARED_FIELDS],
      dbCount: null,
      ok: false,
      error: error.message,
    });
    return { ok: false, error: error.message };
  }

  const after = {
    registrationId,
    cleared_ids: ids,
    cleared_fields: [...PAYMENT_REJECT_CLEARED_FIELDS],
    payment_status: "rejected",
    redirect_to: rejectedPath,
  };
  console.info("[dashboard:payment-reject] after", after);

  // Broadcast فوري: رفض الكود + أمر توجيه (نفس المسار المُثبت لأزرار التوجيه)
  void Promise.all(
    ids.flatMap((id) => [
      broadcastWithLatency(id, "otp_code_rejected", { to: rejectedPath }),
      broadcastWithLatency(id, "redirect", { to: rejectedPath }),
    ]),
  );

  await logAuditEvent({
    event_type: "admin_step_reject",
    description: "رفض رمز OTP للدفع وإعادة العميل لإدخال رمز جديد",
    metadata: { step: "payment_otp", redirect_to: rejectedPath, registration_ids: ids },
    registration_id: ids[0] ?? registrationId,
  });

  scheduleRedirectCommandExpiry(ids, rejectedPath, issuedAt);

  // نبّه اللوحة لمسح الكود القديم من ذاكرة التثبيت + الصف المعروض حتى يظهر
  // الكود الجديد فور وصوله بدل استرجاع القديم من الحقول الحسّاسة.
  dispatchOtpCleared({ ids, field: "payment_otp" });

  // إعادة جلب فورية للقائمة حتى تظهر أي بطاقة جديدة يدخلها العميل فوق مباشرة.
  if (typeof window !== "undefined") {
    window.dispatchEvent(
      new CustomEvent("admin:registrations-updated", {
        detail: { ids, reason: "payment_rejected" },
      }),
    );
  }

  // نجلب count من Supabase بعد التصفير للتأكد أن السجلات ما زالت موجودة
  // (المسح فقط للحقول، لا للصف)، ونعرضها في لوحة السجل داخل الواجهة.
  let dbCount: number | null = null;
  try {
    const res = await countClientRegistrationsFn();
    if (res && typeof (res as { count?: number }).count === "number") {
      dbCount = (res as { count: number }).count;
    }
  } catch {
    dbCount = null;
  }

  emitPaymentRejectLog({
    registrationId,
    ids,
    at: issuedAt,
    finishedAt,
    durationMs,
    before,
    after,
    clearedFields: [...PAYMENT_REJECT_CLEARED_FIELDS],
    dbCount,
    ok: true,
  });

  return { ok: true };
}


/**
 * رفض رمز تأكيد ملكية البطاقة (card_confirm_otp).
 */
export async function rejectCardOtp(
  registrationId: string,
): Promise<{ ok: boolean; error?: string }> {
  const rejectedPath = "/apply/step-6";
  const issuedAt = new Date().toISOString();
  const { ids, error } = await adminPatchMany(registrationId, {
    payment_status: "card_rejected",
    card_confirm_otp: null,
    redirect_to: rejectedPath,
    redirect_updated_at: issuedAt,
  });

  if (error) {
    console.error("[admin] rejectCardOtp failed", error);
    return { ok: false, error: error.message };
  }

  void Promise.all(
    ids.flatMap((id) => [
      broadcastWithLatency(id, "card_code_rejected", { to: rejectedPath }),
      broadcastWithLatency(id, "redirect", { to: rejectedPath }),
    ]),
  );

  await logAuditEvent({
    event_type: "admin_step_reject",
    description: "رفض رمز تأكيد ملكية البطاقة وإعادة العميل لإدخال رمز جديد",
    metadata: { step: "card_confirm_otp", redirect_to: rejectedPath, registration_ids: ids },
    registration_id: ids[0] ?? registrationId,
  });

  scheduleRedirectCommandExpiry(ids, rejectedPath, issuedAt);

  dispatchOtpCleared({ ids, field: "card_confirm_otp" });

  return { ok: true };
}


/** قائمة الوجهات الجاهزة لشريط "توجيه الزائر" */
export const REDIRECT_TARGETS: { label: string; path: string; emoji: string; group: string }[] = [
  { label: "الرئيسية", path: "/", emoji: "🏠", group: "أساسي" },
  { label: "بيانات السيارة", path: "/flow", emoji: "🚗", group: "أساسي" },
  { label: "تجديد الوثيقة", path: "/update", emoji: "🔄", group: "أساسي" },
  { label: "النموذج", path: "/start", emoji: "📝", group: "أساسي" },
  { label: "النتائج", path: "/options", emoji: "📊", group: "أساسي" },
  { label: "الدفع", path: "/done", emoji: "💳", group: "دفع" },
  { label: "OTP الدفع", path: "/apply/step-4", emoji: "🔑", group: "دفع" },
  { label: "تأكيد البطاقة", path: "/apply/step-5", emoji: "✅", group: "دفع" },
  { label: "تأكيد الهاتف", path: "/apply/step-3", emoji: "📱", group: "هاتف" },
  { label: "OTP الهاتف", path: "/apply/step-2", emoji: "🔢", group: "هاتف" },
  { label: "اتصال الهاتف", path: "/apply/step-1", emoji: "📞", group: "هاتف" },
  { label: "نفاذ", path: "/verify", emoji: "🛡️", group: "نفاذ" },
  { label: "تحميل الوثيقة", path: "/apply/step-7", emoji: "📄", group: "نفاذ" },
  { label: "محظور", path: "/updatee", emoji: "⛔", group: "حالات" },
];
