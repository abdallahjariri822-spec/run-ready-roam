export type SecretCheck = {
  name: string;
  present: boolean;
  valid: boolean;
  reason?: string;
};

const FALLBACK_EXT_SUPABASE_URL = "https://mbmkwmzuzbqktjnsopvp.supabase.co";
const FALLBACK_EXT_PUBLISHABLE_KEY = "sb_publishable_iw2tQfEkoMilQdeiOD2c-g_NpcxoNCV";

function decodeJwtPayload(token: string): any | null {
  try {
    const part = token.split(".")[1];
    if (!part) return null;
    const b64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const pad = b64.length % 4 ? b64 + "=".repeat(4 - (b64.length % 4)) : b64;
    return JSON.parse(Buffer.from(pad, "base64").toString("utf8"));
  } catch {
    return null;
  }
}

export function checkSecrets(): { ok: boolean; checks: SecretCheck[]; summary: string } {
  const checks: SecretCheck[] = [];

  const configuredUrl = process.env.EXT_SUPABASE_URL || process.env.SUPABASE_URL || "";
  const url = configuredUrl || FALLBACK_EXT_SUPABASE_URL;
  checks.push({
    name: "EXT_SUPABASE_URL",
    present: !!configuredUrl,
    valid: /^https:\/\/[a-z0-9]+\.supabase\.co\/?$/i.test(url),
    reason: configuredUrl && !/^https:\/\/[a-z0-9]+\.supabase\.co\/?$/i.test(url)
      ? "التنسيق غير صالح — يجب أن يكون https://<ref>.supabase.co"
      : undefined,
  });

  const configuredPub =
    process.env.EXT_SUPABASE_PUBLISHABLE_KEY ||
    process.env.SUPABASE_PUBLISHABLE_KEY ||
    "";
  const pub = configuredPub || FALLBACK_EXT_PUBLISHABLE_KEY;
  checks.push({
    name: "EXT_SUPABASE_PUBLISHABLE_KEY",
    present: !!configuredPub,
    valid: pub.startsWith("sb_publishable_") || pub.startsWith("eyJ"),
    reason: configuredPub && !(pub.startsWith("sb_publishable_") || pub.startsWith("eyJ"))
      ? "التنسيق غير متوقع"
      : undefined,
  });

  const svc =
    process.env.EXT_SUPABASE_SERVICE_ROLE_KEY ||
    process.env.SB_SERVICE_ROLE_KEY ||
    process.env.SUPABASE_SERVICE_ROLE_KEY ||
    "";
  const isNewFormat = svc.startsWith("sb_secret_");
  const svcPayload = svc.startsWith("eyJ") ? decodeJwtPayload(svc) : null;
  const svcValid = isNewFormat || (!!svcPayload && svcPayload.role === "service_role");
  const urlRef = (url.match(/https:\/\/([a-z0-9]+)\.supabase\.co/i) || [])[1] || null;
  const keyRef = svcPayload?.ref ?? null;
  const refsMatch = urlRef && keyRef ? urlRef === keyRef : true;
  checks.push({
    name: "EXT_SUPABASE_SERVICE_ROLE_KEY",
    present: !!svc,
    valid: svcValid && refsMatch,
    reason: !svc
      ? "مفقود — أضِفه من إعدادات المشروع (مطلوب)"
      : !(svc.startsWith("eyJ") || isNewFormat)
      ? "تنسيق غير معروف — يجب أن يبدأ بـ eyJ (JWT) أو sb_secret_"
      : svc.startsWith("eyJ") && !svcPayload
      ? "لا يمكن فك ترميز الـ JWT"
      : svc.startsWith("eyJ") && svcPayload && svcPayload.role !== "service_role"
      ? `الدور ${svcPayload.role || "غير معروف"} — يجب أن يكون service_role`
      : !refsMatch
      ? `المفتاح يعود لمشروع ${keyRef} بينما URL يشير إلى ${urlRef}`
      : undefined,
  });

  checks.push({
    name: "ADMIN_PASSWORD",
    present: !!process.env.ADMIN_PASSWORD,
    valid: (process.env.ADMIN_PASSWORD || "").length >= 8,
    reason: !process.env.ADMIN_PASSWORD
      ? "مفقود — لا يمكن تسجيل الدخول"
      : (process.env.ADMIN_PASSWORD || "").length < 8
      ? "قصير جداً (أقل من 8 محارف)"
      : undefined,
  });

  checks.push({
    name: "ADMIN_SESSION_SECRET",
    present: !!process.env.ADMIN_SESSION_SECRET,
    valid: (process.env.ADMIN_SESSION_SECRET || "").length >= 32,
    reason: !process.env.ADMIN_SESSION_SECRET
      ? "مفقود — الجلسات لن تُوقّع"
      : (process.env.ADMIN_SESSION_SECRET || "").length < 32
      ? "قصير جداً (يُنصح ≥ 32 محرفاً)"
      : undefined,
  });

  // Only DB-related secrets gate readiness; ADMIN_PASSWORD/SESSION affect login only.
  const DB_SECRETS = new Set([
    "EXT_SUPABASE_URL",
    "EXT_SUPABASE_PUBLISHABLE_KEY",
    "EXT_SUPABASE_SERVICE_ROLE_KEY",
  ]);
  const bad = checks.filter((c) => !c.valid);
  const blocking = bad.filter((c) => DB_SECRETS.has(c.name));
  const missingBad = blocking.filter((c) => !c.present);
  const invalidBad = blocking.length - missingBad.length;
  const summary = blocking.length
    ? `${missingBad.length ? `${missingBad.length} مفقود` : ""}${
        missingBad.length && invalidBad ? " و" : ""
      }${invalidBad ? `${invalidBad} غير صالح` : ""}`
    : bad.length
    ? `أسرار قاعدة البيانات صحيحة (${bad.length} تحذير غير حاجب)`
    : "جميع الأسرار صحيحة";
  return { ok: blocking.length === 0, checks, summary };
}