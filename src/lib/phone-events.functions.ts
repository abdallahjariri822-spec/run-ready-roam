import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type PhoneEventRow = {
  id: string;
  createdAt: string;
  accepted: boolean;
  registrationId: string | null;
  sessionId: string | null;
  normalized: string | null;
  rawSample: string | null;
  reason: string | null;
};

export const listPhoneEventsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({
        onlyRejected: z.boolean().optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .optional()
      .parse(i),
  )
  .handler(async ({ data }): Promise<{ rows: PhoneEventRow[]; error: string | null }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      const types = data?.onlyRejected
        ? ["beacon_patch_phone_rejected"]
        : ["beacon_patch_phone_rejected", "beacon_patch_phone_accepted"];

      const { data: rows, error } = await supabaseAdmin
        .from("audit_logs")
        .select("id,created_at,event_type,registration_id,session_id,metadata")
        .in("event_type", types)
        .order("created_at", { ascending: false })
        .limit(data?.limit ?? 200);

      if (error) return { rows: [], error: error.message };

      const mapped: PhoneEventRow[] = (rows ?? []).map((r: any) => {
        const meta = (r.metadata ?? {}) as Record<string, unknown>;
        return {
          id: r.id,
          createdAt: r.created_at,
          accepted: r.event_type === "beacon_patch_phone_accepted",
          registrationId: r.registration_id ?? null,
          sessionId: r.session_id ?? null,
          normalized: (meta['normalized'] as string) ?? null,
          rawSample: (meta['raw_sample'] as string) ?? (meta['sample'] as string) ?? null,
          reason: (meta['reason'] as string) ?? null,
        };
      });

      return { rows: mapped, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[phone-events] failed:", msg);
      return { rows: [], error: msg };
    }
  });
