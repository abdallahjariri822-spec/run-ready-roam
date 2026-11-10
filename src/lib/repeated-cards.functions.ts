import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";
import { supabaseAdmin } from "@/integrations/supabase-ext/client.server";

/**
 * Reads `public.repeated_cards` via supabaseAdmin (service_role).
 * The view is not exposed to anon; we must go through service_role.
 * Returns rows as-is so the UI can render whatever columns the view exposes.
 */
export const listRepeatedCardsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({ limit: z.number().int().min(1).max(1000).optional() })
      .parse(input ?? {}),
  )
  .handler(async ({ data }) => {
    const limit = data.limit ?? 200;
    const { data: rows, error } = await supabaseAdmin
      .from("repeated_cards" as never)
      .select("*")
      .limit(limit);
    if (error) {
      // Surface the full Postgres error so the UI can display it verbatim.
      const msg =
        [error.message, (error as { details?: string }).details, (error as { hint?: string }).hint]
          .filter(Boolean)
          .join(" — ") || "Unknown error";
      throw new Error(msg);
    }
    // Serialize to JSON-safe values so TanStack Start can transport them.
    return JSON.parse(JSON.stringify(rows ?? [])) as Array<Record<string, string | number | boolean | null>>;
  });

