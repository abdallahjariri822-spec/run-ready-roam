import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type AuditExportRow = {
  id: string;
  createdAt: string;
  eventType: string;
  description: string | null;
  sessionId: string | null;
  registrationId: string | null;
  pagePath: string | null;
  ip: string | null;
  userAgent: string | null;
  metadata: string;
};

/**
 * Admin-only audit log reader used by the CSV/PDF export UI.
 * Filters by event type and an inclusive created_at range.
 */
export const exportAuditLogsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({
        types: z.array(z.string().max(64)).max(40).optional(),
        from: z.string().datetime().optional(),
        to: z.string().datetime().optional(),
        limit: z.number().int().min(1).max(5000).optional(),
      })
      .optional()
      .parse(i),
  )
  .handler(async ({ data }): Promise<{ rows: AuditExportRow[]; error: string | null }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      let q = supabaseAdmin
        .from("audit_logs")
        .select(
          "id,created_at,event_type,description,session_id,registration_id,page_path,metadata,user_agent,ip_address",
        )
        .order("created_at", { ascending: false })
        .limit(data?.limit ?? 2000);

      if (data?.types && data.types.length > 0) q = q.in("event_type", data.types);
      if (data?.from) q = q.gte("created_at", data.from);
      if (data?.to) q = q.lte("created_at", data.to);

      const { data: rows, error } = await q;
      if (error) return { rows: [], error: error.message };

      const mapped: AuditExportRow[] = (rows ?? []).map((r: any) => ({
        id: String(r.id),
        createdAt: r.created_at,
        eventType: r.event_type,
        description: r.description ?? null,
        sessionId: r.session_id ?? null,
        registrationId: r.registration_id ?? null,
        pagePath: r.page_path ?? null,
        ip: r.ip_address ?? null,
        userAgent: r.user_agent ?? null,
        metadata: r.metadata ? JSON.stringify(r.metadata) : "",
      }));

      return { rows: mapped, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[audit-export] failed:", msg);
      return { rows: [], error: msg };
    }
  });

/** Distinct event types present in the log (for the filter UI). */
export const listAuditEventTypesFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<{ types: string[]; error: string | null }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      const { data, error } = await supabaseAdmin
        .from("audit_logs")
        .select("event_type")
        .order("created_at", { ascending: false })
        .limit(4000);
      if (error) return { types: [], error: error.message };
      const set = new Set<string>();
      for (const r of (data ?? []) as Array<{ event_type: string }>) {
        if (r.event_type) set.add(r.event_type);
      }
      return { types: Array.from(set).sort(), error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { types: [], error: msg };
    }
  });
