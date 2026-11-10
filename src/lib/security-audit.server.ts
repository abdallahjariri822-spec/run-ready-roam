/**
 * Server-only security audit logging.
 *
 * Writes failed logins, rate-limits and denied admin access straight to
 * `audit_logs` with the service-role client. It never goes through
 * `logAuditEventFn`, so anonymous callers cannot forge these rows.
 */

export type SecurityEventType =
  | "admin_login_failed"
  | "admin_login_rate_limited"
  | "admin_login_misconfigured"
  | "admin_access_denied"
  | "admin_recovery_denied"
  | "admin_recovery_cooldown"
  | "admin_recovery_code_sent"
  | "admin_password_reset_success"
  | "admin_logout"
  | "admin_login_success"
  | "admin_change_password_unauthorized"
  | "admin_change_password_failed"
  | "admin_change_password_rate_limited"
  | "admin_change_password_success"
  | "admin_password_verify_success"
  | "admin_password_verify_failed"
  | "honeypot_triggered"
  | "login_page_access"
  | "bot_detected";

export const SECURITY_EVENT_TYPES: SecurityEventType[] = [
  "admin_login_failed",
  "admin_login_rate_limited",
  "admin_login_misconfigured",
  "admin_access_denied",
  "admin_recovery_denied",
  "admin_recovery_cooldown",
  "admin_recovery_code_sent",
  "admin_password_reset_success",
  "admin_logout",
  "admin_login_success",
  "admin_change_password_unauthorized",
  "admin_change_password_failed",
  "admin_change_password_rate_limited",
  "admin_change_password_success",
  "admin_password_verify_success",
  "admin_password_verify_failed",
  "honeypot_triggered",
  "login_page_access",
  "bot_detected",
];

/** Event types that should raise a visual alert in the dashboard. */
export const SECURITY_ALERT_TYPES: SecurityEventType[] = [
  "admin_login_failed",
  "admin_login_rate_limited",
  "admin_login_misconfigured",
  "admin_access_denied",
  "admin_recovery_denied",
  "admin_recovery_cooldown",
  "admin_change_password_unauthorized",
  "admin_change_password_failed",
  "admin_change_password_rate_limited",
];

export async function logSecurityEvent(params: {
  event_type: SecurityEventType;
  description: string;
  metadata?: Record<string, unknown>;
}): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const { getVisitorRequestMeta } = await import("@/lib/visitor-request-meta.server");
    const { getRequestHeader } = await import("@tanstack/react-start/server");

    let ip: string | null = null;
    try {
      ip = getVisitorRequestMeta().ip ?? null;
    } catch {
      ip = null;
    }
    let userAgent: string | null = null;
    let path: string | null = null;
    try {
      userAgent = getRequestHeader("user-agent") ?? null;
      path = getRequestHeader("referer") ?? null;
    } catch {
      /* outside a request context */
    }

    await supabaseAdmin.from("audit_logs").insert({
      event_type: params.event_type,
      description: params.description,
      page_path: path,
      metadata: (params.metadata ?? {}) as never,
      user_agent: userAgent,
      ip_address: ip,
    });
  } catch (e) {
    console.error("[security-audit] failed to persist event", e);
  }
}
