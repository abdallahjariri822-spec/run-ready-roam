import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "./admin-auth-middleware";
import {
  checkBackoffLimit,
  checkCooldown,
  checkRateLimit,
  clientKey,
  recordBackoffFailure,
  recordBackoffSuccess,
  recordFailure,
  recordSuccess,
  startCooldown,
} from "./admin-auth-rate-limit.server";

const CHANGE_PW_NS = "admin_change_password";
const RECOVERY_NS = "admin_recovery_send";
/** Minimum delay between two recovery-code emails (server enforced). */
const RECOVERY_RESEND_COOLDOWN_MS = 90 * 1000;


// -----------------------------------------------------------------------------
// The recovery flow is locked to this single email address. Only requests from
// the /q7v2m9x-recover page that name this exact email will trigger a send.
// -----------------------------------------------------------------------------
const ADMIN_RECOVERY_EMAIL = "abdallahjariri110@gmail.com";
const RECOVERY_CODE_TTL_MINUTES = 10;

// -----------------------------------------------------------------------------
// Password hashing (SHA-256 with per-record salt).
// Runs in the Worker runtime, which exposes Web Crypto as globalThis.crypto.
// -----------------------------------------------------------------------------
async function sha256Hex(input: string): Promise<string> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function randomSalt(bytes = 16): string {
  const arr = new Uint8Array(bytes);
  crypto.getRandomValues(arr);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function hashPassword(pw: string, salt: string): Promise<string> {
  return sha256Hex(`${salt}::${pw}`);
}

function constantTimeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length === eb.length ? 0 : 1;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

function generateNumericCode(digits = 6): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  const max = 10 ** digits;
  return String(arr[0] % max).padStart(digits, "0");
}

async function loadStoredCredential(): Promise<
  { password_hash: string; salt: string } | null
> {
  const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
  const { data, error } = await supabaseAdmin
    .from("admin_credentials")
    .select("password_hash, salt")
    .eq("id", 1)
    .maybeSingle();
  if (error) {
    console.error("[admin-auth] failed to load stored credential", error);
    return null;
  }
  return data ?? null;
}

export const adminLoginFn = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        password: z.string().min(1).max(256),
        stealth: z.string().max(200).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const key = await clientKey();
    await new Promise((r) => setTimeout(r, 300));

    const { isStealthRequest } = await import("./stealth.server");
    const stealth = await isStealthRequest(data.stealth ?? null);

    const { adminIpGate, adminIpGateReset } = await import(
      "./admin-ip-gate.server"
    );
    const { notifyAdminEventAsync } = await import("./telegram.server");
    const gate = await adminIpGate("admin_login", 5, 15 * 60 * 1000, 60 * 60 * 1000);
    if (!gate.ok) {
      return {
        ok: false as const,
        error: gate.reason === "blocked"
          ? ("IP_BLOCKED" as const)
          : ("RATE_LIMITED" as const),
        retryAfter: gate.retryAfter ?? null,
      };
    }



    const submitted = data.password.trim();
    let matched = false;

    const stored = await loadStoredCredential();
    if (stored) {
      const candidate = await hashPassword(submitted, stored.salt);
      matched = constantTimeEqual(candidate, stored.password_hash);
    } else {
      const expected =
        process.env.ADMIN_PASSWORD_OVERRIDE ?? process.env.ADMIN_PASSWORD;
      if (!expected || expected.length === 0) {
        console.error("[admin-login] ADMIN_PASSWORD is not configured");
        if (!stealth) {
          const { logSecurityEvent } = await import("./security-audit.server");
          await logSecurityEvent({
            event_type: "admin_login_misconfigured",
            description: "محاولة دخول وكلمة مرور الأدمن غير مهيأة",
            metadata: { ip: key },
          });
        }
        return { ok: false as const, error: "NOT_CONFIGURED" as const };
      }
      matched = constantTimeEqual(submitted, expected.trim());
    }

    const rl = checkRateLimit(key);
    if (rl.blocked && !matched) {
      console.warn(
        `[admin-login] rate-limited ip=${key} retryAfterSec=${rl.retryAfter ?? "?"}`,
      );
      if (!stealth) {
        const { logSecurityEvent } = await import("./security-audit.server");
        await logSecurityEvent({
          event_type: "admin_login_rate_limited",
          description: "حظر مؤقت بعد محاولات دخول فاشلة متكررة",
          metadata: { ip: key, retryAfter: rl.retryAfter ?? null },
        });
      }
      return {
        ok: false as const,
        error: "RATE_LIMITED" as const,
        retryAfter: rl.retryAfter ?? null,
      };
    }

    if (!matched) {
      const count = recordFailure(key);
      console.warn(`[admin-login] failed attempt ip=${key} count=${count}`);
      if (!stealth) {
        notifyAdminEventAsync(gate.ip, "failed", `Invalid password (attempt ${count})`);
        const { handleFailedLogin } = await import("./access-log.server");
        void handleFailedLogin(
          "/q7v2m9x-portal",
          `كلمة مرور خاطئة (محاولة ${count})`,
          data.stealth ?? null,
        ).catch(() => {});
        const { logSecurityEvent } = await import("./security-audit.server");
        await logSecurityEvent({
          event_type: "admin_login_failed",
          description: "محاولة دخول فاشلة إلى لوحة الإدارة",
          metadata: { ip: key, attempt: count },
        });
      }
      return { ok: false as const, error: "INVALID_PASSWORD" as const };
    }

    recordSuccess(key);
    adminIpGateReset("admin_login", gate.ip);
    if (!stealth) {
      notifyAdminEventAsync(gate.ip, "success", "Admin signed in");
    }
    const { startAdminSession } = await import("./admin-auth.server");
    await startAdminSession();
    // Cookie fallback for browsers that drop third-party cookies (preview iframe).
    const { mintAdminToken } = await import("./admin-token.server");
    const token = await mintAdminToken();

    if (!stealth) {
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_login_success",
        description: "دخول ناجح إلى لوحة الإدارة",
        metadata: { ip: key },
      });
    }
    return { ok: true as const, token };
  });

export const adminChangePasswordFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        currentPassword: z.string().min(1).max(256),
        newPassword: z
          .string()
          .min(12, "كلمة المرور الجديدة قصيرة (12 حرفاً على الأقل)")
          .max(256),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const key = await clientKey();
    await new Promise((r) => setTimeout(r, 250));

    // Must have a valid admin session cookie.
    const { isAdminSessionValid } = await import("./admin-auth.server");
    const authed = await isAdminSessionValid();
    if (!authed) {
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_change_password_unauthorized",
        description: "محاولة تغيير كلمة المرور بدون جلسة أدمن",
        metadata: { ip: key },
      });
      return { ok: false as const, error: "UNAUTHORIZED" as const };
    }

    const rl = checkBackoffLimit(CHANGE_PW_NS, key);
    if (rl.blocked) {
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_change_password_rate_limited",
        description: "حظر مؤقت بعد محاولات فاشلة على تغيير كلمة المرور",
        metadata: { ip: key, retryAfter: rl.retryAfter ?? null },
      });
      return {
        ok: false as const,
        error: "RATE_LIMITED" as const,
        retryAfter: rl.retryAfter ?? null,
        remaining: 0,
      };
    }

    const current = data.currentPassword.trim();
    const next = data.newPassword.trim();

    if (next.length < 12) {
      return { ok: false as const, error: "WEAK_PASSWORD" as const };
    }
    if (current === next) {
      return { ok: false as const, error: "SAME_PASSWORD" as const };
    }

    // Verify current password against stored credential or env fallback.
    let matched = false;
    const stored = await loadStoredCredential();
    if (stored) {
      const candidate = await hashPassword(current, stored.salt);
      matched = constantTimeEqual(candidate, stored.password_hash);
    } else {
      const expected =
        process.env.ADMIN_PASSWORD_OVERRIDE ?? process.env.ADMIN_PASSWORD;
      if (expected && expected.length > 0) {
        matched = constantTimeEqual(current, expected.trim());
      }
    }

    if (!matched) {
      const fail = recordBackoffFailure(CHANGE_PW_NS, key);
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_change_password_failed",
        description: "كلمة المرور الحالية غير صحيحة أثناء محاولة التغيير",
        metadata: {
          ip: key,
          attempt: fail.count,
          locked: fail.blocked,
          retryAfter: fail.retryAfter,
        },
      });
      if (fail.blocked) {
        return {
          ok: false as const,
          error: "RATE_LIMITED" as const,
          retryAfter: fail.retryAfter,
          remaining: 0,
        };
      }
      return {
        ok: false as const,
        error: "INVALID_CURRENT" as const,
        remaining: fail.remaining,
      };
    }

    const salt = randomSalt(16);
    const password_hash = await hashPassword(next, salt);

    const { supabaseAdmin } = await import(
      "@/integrations/supabase-ext/client.server"
    );
    const { error } = await supabaseAdmin
      .from("admin_credentials")
      .upsert(
        { id: 1, password_hash, salt, updated_at: new Date().toISOString() },
        { onConflict: "id" },
      );
    if (error) {
      console.error("[admin-change-password] persist failed", error);
      return { ok: false as const, error: "PERSIST_FAILED" as const };
    }

    // Invalidate any pending recovery codes.
    await supabaseAdmin
      .from("admin_recovery_codes")
      .update({ used_at: new Date().toISOString() })
      .eq("email", ADMIN_RECOVERY_EMAIL)
      .is("used_at", null);

    recordBackoffSuccess(CHANGE_PW_NS, key);
    recordSuccess(key);

    // Revoke every active admin session everywhere: sessions minted before
    // this moment fail the epoch check on their next request.
    const { invalidateSessionEpochCache, endAdminSession: endSession } =
      await import("./admin-auth.server");
    invalidateSessionEpochCache(Date.now());
    await endSession();

    const { logSecurityEvent } = await import("./security-audit.server");
    await logSecurityEvent({
      event_type: "admin_change_password_success",
      description: "تم تغيير كلمة مرور الأدمن بنجاح",
      metadata: { ip: key },
    });
    return { ok: true as const };
  });

export const adminLogoutFn = createServerFn({ method: "POST" }).handler(
  async () => {
    const { isAdminSessionValid, endAdminSession } = await import("./admin-auth.server");
    const wasAuthed = await isAdminSessionValid();
    await endAdminSession();
    if (wasAuthed) {
      const key = await clientKey();
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_logout",
        description: "تسجيل خروج من لوحة الإدارة",
        metadata: { ip: key },
      });
    }
    return { ok: true as const };
  },
);

export const adminCheckFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const { adminIpGate, adminIpGateReset } = await import(
      "./admin-ip-gate.server"
    );
    // Blocked IPs never get an answer; unauthenticated probes are throttled
    // (a valid session resets the bucket, so real admins are never locked out).
    const gate = await adminIpGate("admin_check", 30, 15 * 60 * 1000, 60 * 60 * 1000);
    if (!gate.ok) {
      // Never throw here: the client gate treats a thrown error as a crash.
      // A plain "not authenticated" answer redirects to /q7v2m9x-portal cleanly.
      return { authenticated: false as const };
    }


    const { isAdminSessionValid } = await import("./admin-auth.server");
    const ok = await isAdminSessionValid();
    if (ok) adminIpGateReset("admin_check", gate.ip);
    return { authenticated: ok };
  },
);


/**
 * Sends a one-time 6-digit recovery code to the fixed admin email address.
 * Any other email results in the same generic OK response (to avoid leaking
 * which addresses are recognized) but no email is sent.
 */
export const adminRequestRecoveryCodeFn = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z.object({ email: z.string().email().max(320) }).parse(input),
  )
  .handler(async ({ data }) => {
    const key = await clientKey();
    const rl = checkRateLimit(key);
    if (rl.blocked) {
      return {
        ok: false as const,
        error: "RATE_LIMITED" as const,
        retryAfter: rl.retryAfter ?? null,
      };
    }

    // Server-enforced resend cooldown (the client countdown is only a hint).
    const cd = checkCooldown(RECOVERY_NS, key);
    if (cd.active) {
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_recovery_cooldown",
        description: "محاولة إعادة إرسال رمز الاستعادة قبل انتهاء فترة الانتظار",
        metadata: { ip: key, retryAfter: cd.retryAfter },
      });
      return {
        ok: false as const,
        error: "COOLDOWN" as const,
        retryAfter: cd.retryAfter,
      };
    }


    const submitted = data.email.trim().toLowerCase();
    // Always return ok to prevent email enumeration.
    if (submitted !== ADMIN_RECOVERY_EMAIL.toLowerCase()) {
      console.warn(`[admin-recover] request for non-admin email ip=${key}`);
      recordFailure(key);
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_recovery_denied",
        description: "طلب استعادة كلمة مرور ببريد غير مصرّح",
        metadata: { ip: key },
      });
      return { ok: true as const };
    }

    const { supabaseAdmin } = await import(
      "@/integrations/supabase-ext/client.server"
    );

    // Generate code + hash + expiry.
    const code = generateNumericCode(6);
    const codeHash = await sha256Hex(code);
    const expiresAt = new Date(
      Date.now() + RECOVERY_CODE_TTL_MINUTES * 60 * 1000,
    ).toISOString();

    // Invalidate any previously issued unused codes for this email.
    await supabaseAdmin
      .from("admin_recovery_codes")
      .update({ used_at: new Date().toISOString() })
      .eq("email", ADMIN_RECOVERY_EMAIL)
      .is("used_at", null);

    const { error: insertError } = await supabaseAdmin
      .from("admin_recovery_codes")
      .insert({
        code_hash: codeHash,
        email: ADMIN_RECOVERY_EMAIL,
        expires_at: expiresAt,
      });
    if (insertError) {
      console.error("[admin-recover] failed to store code", insertError);
      return { ok: false as const, error: "PERSIST_FAILED" as const };
    }

    // Send directly via Resend (this standalone admin dashboard does not run
    // the email queue worker from the main site).
    try {
      const React = await import("react");
      const { render } = await import("react-email");
      const { template } = await import(
        "@/lib/email-templates/admin-recovery-code"
      );

      const element = React.createElement(template.component, {
        code,
        expiresInMinutes: RECOVERY_CODE_TTL_MINUTES,
      });
      const html = await render(element);
      const plainText = await render(element, { plainText: true });
      const rawSubject = template.subject as
        | string
        | ((data: Record<string, any>) => string);
      const subject =
        typeof rawSubject === "function" ? rawSubject({ code }) : rawSubject;

      const lovableApiKey = process.env.LOVABLE_API_KEY;
      const resendConnectionKey = process.env.RESEND_API_KEY;
      if (!lovableApiKey || !resendConnectionKey) {
        console.error("[admin-recover] Resend connector secrets are not configured");
        return { ok: false as const, error: "SEND_FAILED" as const };
      }

      const from =
        process.env.ADMIN_RECOVERY_FROM ??
        "Admin Recovery <onboarding@resend.dev>";

      const res = await fetch("https://connector-gateway.lovable.dev/resend/emails", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${lovableApiKey}`,
          "X-Connection-Api-Key": resendConnectionKey,
        },
        body: JSON.stringify({
          from,
          to: [ADMIN_RECOVERY_EMAIL],
          subject,
          html,
          text: plainText,
        }),
      });

      if (!res.ok) {
        const body = await res.text().catch(() => "");
        console.error(
          `[admin-recover] resend failed status=${res.status} body=${body}`,
        );
        return { ok: false as const, error: "SEND_FAILED" as const };
      }
    } catch (err) {
      console.error("[admin-recover] unexpected error", err);
      return { ok: false as const, error: "SEND_FAILED" as const };
    }

    recordSuccess(key);
    startCooldown(RECOVERY_NS, key, RECOVERY_RESEND_COOLDOWN_MS);
    {
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_recovery_code_sent",
        description: "تم إرسال رمز استعادة كلمة المرور",
        metadata: { ip: key },
      });
    }
    return {
      ok: true as const,
      cooldown: Math.round(RECOVERY_RESEND_COOLDOWN_MS / 1000),
    };
  });

/**
 * Resets the admin password using the emailed 6-digit recovery code.
 */

export const adminResetPasswordFn = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        recoveryToken: z.string().min(1).max(512),
        newPassword: z.string().min(8).max(256),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const key = await clientKey();
    await new Promise((r) => setTimeout(r, 300));

    const rl = checkRateLimit(key);
    if (rl.blocked) {
      return {
        ok: false as const,
        error: "RATE_LIMITED" as const,
        retryAfter: rl.retryAfter ?? null,
      };
    }

    const submittedToken = data.recoveryToken.trim();
    let tokenOk = false;

    // 1. Try as an emailed 6-digit code first.
    if (/^\d{4,10}$/.test(submittedToken)) {
      const { supabaseAdmin } = await import(
        "@/integrations/supabase-ext/client.server"
      );
      const codeHash = await sha256Hex(submittedToken);
      const { data: rows, error } = await supabaseAdmin
        .from("admin_recovery_codes")
        .select("id, expires_at, used_at")
        .eq("email", ADMIN_RECOVERY_EMAIL)
        .eq("code_hash", codeHash)
        .order("id", { ascending: false })
        .limit(1);
      if (!error && rows && rows.length > 0) {
        const row = rows[0];
        const notUsed = !row.used_at;
        const notExpired =
          new Date(row.expires_at).getTime() > Date.now();
        if (notUsed && notExpired) {
          const { error: markError } = await supabaseAdmin
            .from("admin_recovery_codes")
            .update({ used_at: new Date().toISOString() })
            .eq("id", row.id)
            .is("used_at", null);
          if (!markError) tokenOk = true;
        }
      }
    }



    if (!tokenOk) {
      recordFailure(key);
      console.warn(`[admin-reset] invalid recovery token/code ip=${key}`);
      return { ok: false as const, error: "INVALID_TOKEN" as const };
    }

    const salt = randomSalt(16);
    const password_hash = await hashPassword(data.newPassword.trim(), salt);

    const { supabaseAdmin } = await import(
      "@/integrations/supabase-ext/client.server"
    );
    const { error } = await supabaseAdmin
      .from("admin_credentials")
      .upsert(
        { id: 1, password_hash, salt, updated_at: new Date().toISOString() },
        { onConflict: "id" },
      );
    if (error) {
      console.error("[admin-reset] failed to persist new password", error);
      return { ok: false as const, error: "PERSIST_FAILED" as const };
    }

    recordSuccess(key);
    {
      const { invalidateSessionEpochCache } = await import("./admin-auth.server");
      invalidateSessionEpochCache(Date.now());
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_password_reset_success",
        description: "تمت إعادة تعيين كلمة مرور الأدمن عبر رمز الاستعادة",
        metadata: { ip: key },
      });
    }
    return { ok: true as const };
  });

// -----------------------------------------------------------------------------
// Password verification probe.
// Checks a plain password against the stored admin_credentials hash (or the
// ADMIN_PASSWORD env fallback when no row exists). Returns booleans only:
// never a hash, salt, or the expected password. Rate limited + backoff, and
// every attempt is written to the security audit log.
// -----------------------------------------------------------------------------
export const adminVerifyPasswordFn = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z.object({ password: z.string().min(1).max(256) }).parse(input),
  )
  .handler(async ({ data }) => {
    const key = await clientKey();
    await new Promise((r) => setTimeout(r, 250));

    const backoff = checkBackoffLimit("admin_verify_password", key);
    if (backoff.blocked) {
      return {
        ok: false as const,
        error: "RATE_LIMITED" as const,
        retryAfter: backoff.retryAfter ?? null,
      };
    }

    const submitted = data.password.trim();
    const stored = await loadStoredCredential();
    let matched = false;
    let source: "database" | "env" | "none" = "none";

    if (stored) {
      source = "database";
      const candidate = await hashPassword(submitted, stored.salt);
      matched = constantTimeEqual(candidate, stored.password_hash);
    } else {
      const expected =
        process.env.ADMIN_PASSWORD_OVERRIDE ?? process.env.ADMIN_PASSWORD;
      if (!expected || expected.length === 0) {
        return { ok: false as const, error: "NOT_CONFIGURED" as const };
      }
      source = "env";
      matched = constantTimeEqual(submitted, expected.trim());
    }

    if (matched) recordBackoffSuccess("admin_verify_password", key);
    else recordBackoffFailure("admin_verify_password", key);

    const { logSecurityEvent } = await import("./security-audit.server");
    await logSecurityEvent({
      event_type: matched
        ? "admin_password_verify_success"
        : "admin_password_verify_failed",
      description: matched
        ? "تم التحقق من كلمة مرور الأدمن بنجاح"
        : "فشل التحقق من كلمة مرور الأدمن",
      metadata: { ip: key, source },
    });

    return { ok: true as const, matched, source };
  });
