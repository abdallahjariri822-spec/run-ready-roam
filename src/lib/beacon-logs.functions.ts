import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type BeaconLogRow = {
  id: string;
  createdAt: string;
  ok: boolean;
  registrationId: string | null;
  sessionId: string | null;
  stage: string | null;
  status: number | null;
  error: string | null;
  pagePath: string | null;
  description: string | null;
  source: string | null;
};

export const listBeaconLogsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({ onlyFailures: z.boolean().optional(), limit: z.number().int().min(1).max(500).optional() })
      .optional()
      .parse(i),
  )
  .handler(async ({ data }): Promise<{ rows: BeaconLogRow[]; error: string | null }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      const types = data?.onlyFailures
        ? ["beacon_patch_failed"]
        : ["beacon_patch_failed", "beacon_patch_ok"];

      const { data: rows, error } = await supabaseAdmin
        .from("audit_logs")
        .select("id,created_at,event_type,description,registration_id,session_id,page_path,metadata")
        .in("event_type", types)
        .order("created_at", { ascending: false })
        .limit(data?.limit ?? 200);

      if (error) return { rows: [], error: error.message };

      const mapped: BeaconLogRow[] = (rows ?? []).map((r: any) => {
        const meta = (r.metadata ?? {}) as Record<string, unknown>;
        return {
          id: r.id,
          createdAt: r.created_at,
          ok: r.event_type === "beacon_patch_ok",
          registrationId: r.registration_id ?? null,
          sessionId: r.session_id ?? null,
          stage: (meta['stage'] as string) ?? null,
          status: (meta['status'] as number) ?? null,
          error: (meta['error'] as string) ?? null,
          pagePath: r.page_path ?? null,
          description: r.description ?? null,
          source: (meta['source'] as string) ?? null,
        };
      });

      return { rows: mapped, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[beacon-logs] failed:", msg);
      return { rows: [], error: msg };
    }
  });
