import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type AdminActivityRow = {
  id: string;
  createdAt: string;
  eventType: string;
  description: string | null;
  ip: string | null;
  userAgent: string | null;
};

/** Login / recovery / password-change events shown in the activity log. */
export const ADMIN_ACTIVITY_TYPES = [
  "admin_login_success",
  "admin_login_failed",
  "admin_login_rate_limited",
  "admin_login_misconfigured",
  "admin_logout",
  "admin_access_denied",
  "admin_recovery_code_sent",
  "admin_recovery_cooldown",
  "admin_recovery_denied",
  "admin_password_reset_success",
  "admin_change_password_success",
  "admin_change_password_failed",
  "admin_change_password_rate_limited",
  "admin_change_password_unauthorized",
] as const;

export const ADMIN_ACTIVITY_GROUPS = {
  login: [
    "admin_login_success",
    "admin_login_failed",
    "admin_login_rate_limited",
    "admin_login_misconfigured",
    "admin_logout",
    "admin_access_denied",
  ],
  recovery: [
    "admin_recovery_code_sent",
    "admin_recovery_cooldown",
    "admin_recovery_denied",
    "admin_password_reset_success",
  ],
  password: [
    "admin_change_password_success",
    "admin_change_password_failed",
    "admin_change_password_rate_limited",
    "admin_change_password_unauthorized",
  ],
} as const;

export type AdminActivityGroup = keyof typeof ADMIN_ACTIVITY_GROUPS;

export const listAdminActivityFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({
        group: z.enum(["all", "login", "recovery", "password"]).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .optional()
      .parse(i),
  )
  .handler(
    async ({
      data,
    }): Promise<{ rows: AdminActivityRow[]; error: string | null }> => {
      try {
        const { supabaseAdmin } = await import(
          "@/integrations/supabase-ext/client.server"
        );
        const group = data?.group ?? "all";
        const types =
          group === "all"
            ? [...ADMIN_ACTIVITY_TYPES]
            : [...ADMIN_ACTIVITY_GROUPS[group]];

        const { data: rows, error } = await supabaseAdmin
          .from("audit_logs")
          .select("id,created_at,event_type,description,user_agent,ip_address")
          .in("event_type", types)
          .order("created_at", { ascending: false })
          .limit(data?.limit ?? 200);

        if (error) return { rows: [], error: "تعذّر قراءة سجل النشاطات" };

        return {
          rows: (rows ?? []).map((r) => ({
            id: String((r as { id: unknown }).id),
            createdAt: (r as { created_at: string }).created_at,
            eventType: (r as { event_type: string }).event_type,
            description:
              (r as { description: string | null }).description ?? null,
            ip: (r as { ip_address: string | null }).ip_address ?? null,
            userAgent: (r as { user_agent: string | null }).user_agent ?? null,
          })),
          error: null,
        };
      } catch {
        return { rows: [], error: "تعذّر قراءة سجل النشاطات" };
      }
    },
  );

/**
 * Purge audit_logs rows whose ip_address matches a caller-supplied list
 * (typically the admin's real IPs / VPN IPs). Admin-only.
 * Returns the deleted count.
 */
export const purgeAdminOwnLogsFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({ ips: z.array(z.string().min(3).max(64)).min(1).max(20) })
      .parse(i),
  )
  .handler(async ({ data }): Promise<{ ok: boolean; deleted: number; error?: string }> => {
    try {
      const ips = Array.from(new Set(data.ips.map((s) => s.trim()).filter(Boolean)));
      if (ips.length === 0) return { ok: true, deleted: 0 };
      const { supabaseAdmin } = await import(
        "@/integrations/supabase-ext/client.server"
      );
      const { data: rows, error } = await supabaseAdmin
        .from("audit_logs")
        .delete()
        .in("ip_address", ips)
        .select("id");
      if (error) return { ok: false, deleted: 0, error: "تعذّر مسح السجلات" };
      return { ok: true, deleted: (rows ?? []).length };
    } catch {
      return { ok: false, deleted: 0, error: "تعذّر مسح السجلات" };
    }
  });

/** Return the configured VPN/admin IPs (from ADMIN_VPN_IP env). */
export const getAdminVpnIpsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<{ ips: string[] }> => {
    const raw = (process.env["ADMIN_VPN_IP"] ?? "").trim();
    const ips = raw
      ? raw.split(/[\s,]+/).map((s) => s.trim()).filter(Boolean)
      : [];
    return { ips };
  });
