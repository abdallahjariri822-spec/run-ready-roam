import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type SecurityEventRow = {
  id: string;
  createdAt: string;
  eventType: string;
  description: string | null;
  ip: string | null;
  userAgent: string | null;
  pagePath: string | null;
  metadata: Record<string, string | number | boolean | null>;
  isAlert: boolean;
};

const ALL_TYPES = [
  "admin_login_failed",
  "admin_login_rate_limited",
  "admin_login_misconfigured",
  "admin_access_denied",
  "admin_recovery_denied",
  "admin_login_success",
];

function normalizeMeta(raw: unknown): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] =
        v === null || typeof v === "string" || typeof v === "number" || typeof v === "boolean"
          ? v
          : JSON.stringify(v);
    }
  }
  return out;
}

const ALERT_TYPES = ALL_TYPES.filter((t) => t !== "admin_login_success");

export const listSecurityEventsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({
        onlyAlerts: z.boolean().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .optional()
      .parse(i),
  )
  .handler(async ({ data }): Promise<{ rows: SecurityEventRow[]; error: string | null }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      const types = data?.onlyAlerts ? ALERT_TYPES : ALL_TYPES;

      const { data: rows, error } = await supabaseAdmin
        .from("audit_logs")
        .select("id,created_at,event_type,description,page_path,metadata,user_agent,ip_address")
        .in("event_type", types)
        .order("created_at", { ascending: false })
        .limit(data?.limit ?? 200);

      if (error) return { rows: [], error: error.message };

      const mapped: SecurityEventRow[] = (rows ?? []).map((r: any) => ({
        id: r.id,
        createdAt: r.created_at,
        eventType: r.event_type,
        description: r.description ?? null,
        ip: r.ip_address ?? null,
        userAgent: r.user_agent ?? null,
        pagePath: r.page_path ?? null,
        metadata: normalizeMeta(r.metadata),
        isAlert: ALERT_TYPES.includes(r.event_type),
      }));

      return { rows: mapped, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[security-events] failed:", msg);
      return { rows: [], error: msg };
    }
  });
