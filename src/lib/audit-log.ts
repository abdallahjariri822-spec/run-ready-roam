import { getVisitorSessionId } from "@/hooks/use-visitor-tracking";
import { logAuditEventFn } from "@/lib/audit-log.functions";

export type AuditEventType =
  | "page_view"
  | "registration_submitted"
  | "otp_requested"
  | "otp_verified"
  | "payment_started"
  | "payment_completed"
  | "visitor_online"
  | "visitor_offline"
  | "admin_view_details"
  | "admin_login"
  | "admin_logout"
  | "session_updated"
  | "admin_payment_status_changed"
  | "card_ownership_verification"
  | "admin_bulk_delete_registrations"
  | "admin_delete_registration"
  | "admin_cleanup_old_registrations"
  | "admin_force_redirect"
  | "admin_step_approve"
  | "admin_step_reject"
  | "admin_toggle_pin";

interface LogEventParams {
  event_type: AuditEventType;
  description: string;
  registration_id?: string | null;
  page_path?: string | null;
  metadata?: Record<string, unknown>;
}

export async function logAuditEvent(params: LogEventParams): Promise<void> {
  try {
    const sessionId = getVisitorSessionId();
    const pagePath =
      params.page_path ?? (typeof window !== "undefined" ? window.location.pathname : null);

    await logAuditEventFn({
      data: {
        event_type: params.event_type,
        description: params.description,
        session_id: sessionId ?? null,
        registration_id: params.registration_id ?? null,
        page_path: pagePath,
        metadata: params.metadata ?? {},
      },
    });
  } catch (e) {
    console.error("[audit] failed to log event", e);
  }
}

