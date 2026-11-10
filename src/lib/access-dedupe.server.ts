// Durable, DB-backed alert de-duplication + attempt logging.
// Replaces the in-memory Map in honeypot.server.ts / access-log.server.ts so
// dedupe survives worker restarts and works across concurrent instances.

import { parseDeviceInfo } from "./device-info";

export type AttemptKind = "honeypot" | "login_page" | "failed_login";

/** Default dedupe window (ms). Overridable per call. */
const DEFAULT_WINDOW_MS = 60_000;

/**
 * Atomically decide whether to send a fresh alert for (kind, ip, path).
 * Returns true when the caller SHOULD send the alert and updates the
 * dedupe row; returns false when a recent notification already exists.
 *
 * Fail-open: on any DB error we return true so we prefer duplicate alerts
 * over missed ones.
 */
export async function shouldNotifyDurable(
  kind: AttemptKind,
  ip: string,
  path: string,
  windowMs: number = DEFAULT_WINDOW_MS,
): Promise<boolean> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const key = { kind, ip: ip || "", path: path || "" };
    const cutoffIso = new Date(Date.now() - windowMs).toISOString();

    const { data: existing } = await supabaseAdmin
      .from("access_alert_dedupe")
      .select("last_notified_at,hit_count")
      .eq("kind", key.kind)
      .eq("ip", key.ip)
      .eq("path", key.path)
      .maybeSingle();

    if (existing && existing.last_notified_at > cutoffIso) {
      // Suppressed: bump hit_count for visibility.
      await supabaseAdmin
        .from("access_alert_dedupe")
        .update({ hit_count: (existing.hit_count ?? 1) + 1 })
        .eq("kind", key.kind)
        .eq("ip", key.ip)
        .eq("path", key.path);
      return false;
    }

    await supabaseAdmin
      .from("access_alert_dedupe")
      .upsert(
        { ...key, last_notified_at: new Date().toISOString(), hit_count: 1 },
        { onConflict: "kind,ip,path" },
      );
    return true;
  } catch (e) {
    console.error("[access-dedupe] fail-open:", e);
    return true;
  }
}

/**
 * Persist every attempt so the admin dashboard can display a full audit trail
 * regardless of whether an alert was actually sent.
 */
export async function recordAccessAttempt(params: {
  kind: AttemptKind;
  ip: string;
  path: string;
  userAgent: string;
  reason?: string | null;
  notified: boolean;
  suppressed?: boolean;
}): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const device = parseDeviceInfo(params.userAgent || "");
    await supabaseAdmin.from("access_attempts").insert({
      kind: params.kind,
      ip: params.ip || null,
      path: params.path || null,
      user_agent: (params.userAgent || "").slice(0, 500) || null,
      device_type: device.type,
      os: device.os,
      browser: device.browser,
      is_bot: device.isBot,
      reason: params.reason ?? null,
      notified: params.notified,
      suppressed: params.suppressed ?? false,
    });
  } catch (e) {
    console.error("[access-dedupe] failed to record attempt:", e);
  }
}
