import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

const AUDIT_EVENT_TYPES = [
  "page_view",
  "registration_submitted",
  "otp_requested",
  "otp_verified",
  "payment_started",
  "payment_completed",
  "visitor_online",
  "visitor_offline",
  "admin_view_details",
  "admin_login",
  "admin_logout",
  "session_updated",
  "admin_payment_status_changed",
  "card_ownership_verification",
  "admin_bulk_delete_registrations",
  "admin_delete_registration",
  "admin_cleanup_old_registrations",
  "admin_force_redirect",
  "admin_step_approve",
  "admin_step_reject",
  "admin_toggle_pin",
] as const;

// Admin-only event types — anonymous callers must not be able to forge these.
// Customer events (page_view, registration_submitted, otp_*, payment_*, visitor_*)
// remain callable without auth so the public flow keeps working.
const ADMIN_ONLY_EVENTS = new Set<(typeof AUDIT_EVENT_TYPES)[number]>([
  "admin_view_details",
  "admin_login",
  "admin_logout",
  "admin_payment_status_changed",
  "admin_bulk_delete_registrations",
  "admin_delete_registration",
  "admin_cleanup_old_registrations",
  "admin_force_redirect",
  "admin_step_approve",
  "admin_step_reject",
  "admin_toggle_pin",
  "card_ownership_verification",
  "session_updated",
]);

export const logAuditEventFn = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        event_type: z.enum(AUDIT_EVENT_TYPES),
        description: z.string().max(1000),
        session_id: z.string().max(128).nullable().optional(),
        registration_id: z.string().uuid().nullable().optional(),
        page_path: z.string().max(512).nullable().optional(),
        metadata: z.record(z.string(), z.unknown()).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    // Gate admin event types behind a valid admin session cookie so that
    // anon callers can't inject fake admin_login / admin_* rows.
    if (ADMIN_ONLY_EVENTS.has(data.event_type)) {
      const { isAdminSessionValid } = await import("@/lib/admin-auth.server");
      const ok = await isAdminSessionValid();
      if (!ok) return { ok: false, error: "UNAUTHORIZED" };
    }

    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const { getVisitorRequestMeta } = await import("@/lib/visitor-request-meta.server");
    const { ip } = getVisitorRequestMeta();
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    const userAgent = getRequestHeader("user-agent") ?? null;

    const { error } = await supabaseAdmin.from("audit_logs").insert({
      event_type: data.event_type,
      description: data.description,
      session_id: data.session_id ?? null,
      registration_id: data.registration_id ?? null,
      page_path: data.page_path ?? null,
      metadata: (data.metadata ?? {}) as never,
      user_agent: userAgent,
      ip_address: ip ?? null,
    });
    if (error) return { ok: false, error: error.message };
    return { ok: true };
  });
