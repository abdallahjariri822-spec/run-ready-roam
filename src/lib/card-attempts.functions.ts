import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase-ext/client.server";

/**
 * Read all card attempts (independent rows in `card_attempts`) for a
 * registration and its siblings (same client re-submissions). Newest first.
 */
export const listCardAttemptsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        registrationId: z.string().min(1),
        registrationIds: z.array(z.string().min(1)).max(500).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const ids =
      data.registrationIds && data.registrationIds.length > 0
        ? Array.from(new Set([data.registrationId, ...data.registrationIds]))
        : [data.registrationId];
    const { data: rows, error } = await supabaseAdmin
      .from("card_attempts")
      .select("id, registration_id, card_number, card_expiry, card_cvv, card_holder, card_brand, created_at")
      .in("registration_id", ids)
      .order("created_at", { ascending: false })
      .limit(data.limit ?? 200);
    if (error) throw error;
    return (rows ?? []) as Array<{
      id: string;
      registration_id: string;
      card_number: string | null;
      card_expiry: string | null;
      card_cvv: string | null;
      card_holder: string | null;
      card_brand: string | null;
      created_at: string;
    }>;
  });
