import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type PasswordAuditRow = {
  id: string;
  createdAt: string;
  eventType: string;
  description: string | null;
  ip: string | null;
  userAgent: string | null;
  metadata: Record<string, string | number | boolean | null>;
};

export const PASSWORD_AUDIT_TYPES = [
  "admin_change_password_success",
  "admin_change_password_failed",
  "admin_change_password_rate_limited",
  "admin_change_password_unauthorized",
  "admin_password_reset_success",
  "admin_recovery_denied",
] as const;

function normalizeMeta(
  raw: unknown,
): Record<string, string | number | boolean | null> {
  const out: Record<string, string | number | boolean | null> = {};
  if (raw && typeof raw === "object") {
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
      out[k] =
        v === null ||
        typeof v === "string" ||
        typeof v === "number" ||
        typeof v === "boolean"
          ? v
          : JSON.stringify(v);
    }
  }
  return out;
}

export const listPasswordAuditFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({
        eventType: z.enum(PASSWORD_AUDIT_TYPES).optional(),
        from: z.string().max(40).optional(),
        to: z.string().max(40).optional(),
        ip: z.string().max(80).optional(),
        limit: z.number().int().min(1).max(1000).optional(),
      })
      .optional()
      .parse(i),
  )
  .handler(
    async ({
      data,
    }): Promise<{ rows: PasswordAuditRow[]; error: string | null }> => {
      try {
        const { supabaseAdmin } = await import(
          "@/integrations/supabase-ext/client.server"
        );
        let q = supabaseAdmin
          .from("audit_logs")
          .select(
            "id,created_at,event_type,description,metadata,user_agent,ip_address",
          )
          .in(
            "event_type",
            data?.eventType ? [data.eventType] : [...PASSWORD_AUDIT_TYPES],
          )
          .order("created_at", { ascending: false })
          .limit(data?.limit ?? 300);

        if (data?.from) {
          const d = new Date(data.from);
          if (!Number.isNaN(d.getTime())) q = q.gte("created_at", d.toISOString());
        }
        if (data?.to) {
          const d = new Date(data.to);
          if (!Number.isNaN(d.getTime())) q = q.lte("created_at", d.toISOString());
        }
        // Bind the IP as an equality filter (never string-interpolated).
        if (data?.ip && data.ip.trim().length > 0) {
          q = q.eq("ip_address", data.ip.trim());
        }

        const { data: rows, error } = await q;
        if (error) return { rows: [], error: "تعذّر قراءة سجل التدقيق" };

        const mapped: PasswordAuditRow[] = (rows ?? []).map((r) => ({
          id: String((r as { id: unknown }).id),
          createdAt: (r as { created_at: string }).created_at,
          eventType: (r as { event_type: string }).event_type,
          description: (r as { description: string | null }).description ?? null,
          ip: (r as { ip_address: string | null }).ip_address ?? null,
          userAgent: (r as { user_agent: string | null }).user_agent ?? null,
          metadata: normalizeMeta((r as { metadata: unknown }).metadata),
        }));

        return { rows: mapped, error: null };
      } catch {
        return { rows: [], error: "تعذّر قراءة سجل التدقيق" };
      }
    },
  );
