import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

/**
 * Receives the final `navigator.sendBeacon` payload when a visitor closes the
 * tab. Keeps `last_seen` accurate without needing anon UPDATE access.
 */
const BodySchema = z.object({
  sessionId: z.string().min(1).max(128),
  offline: z.boolean().optional(),
  currentPage: z.string().max(512).nullish(),
});

const routeOptions: any = {
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => {
        let raw: unknown = null;
        try {
          raw = JSON.parse(await request.text());
        } catch {
          raw = null;
        }
        const parsed = BodySchema.safeParse(raw);
        if (!parsed.success) return new Response("bad request", { status: 400 });

        // Reject scripted clients before touching the database.
        try {
          const { assessHeadersOnly, isHardBlocked, describeAssessment, logBotAssessment } =
            await import("@/lib/bot-detection.server");
          const assessment = await assessHeadersOnly();
          if (isHardBlocked(assessment)) {
            console.warn(`[bot] beacon rejected ${describeAssessment(assessment)}`);
            void logBotAssessment(assessment, "visitor-beacon");
            return new Response("forbidden", { status: 403 });
          }
        } catch (e) {
          console.warn("[bot] beacon assessment failed (allowing)", e);
        }

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
          const patch: Record<string, unknown> = { last_seen: new Date().toISOString() };
          if (parsed.data.currentPage) patch['current_page'] = parsed.data.currentPage;
          const { error } = await supabaseAdmin
            .from("visitor_sessions")
            .update(patch as never)
            .eq("session_id", parsed.data.sessionId);
          if (error) console.error("[visitor-beacon] update failed:", error.message);
        } catch (e) {
          console.error("[visitor-beacon] error:", e instanceof Error ? e.message : String(e));
        }

        return new Response("ok", { status: 200 });
      },
    },
  },
};

export const Route = createFileRoute("/api/public/visitor-beacon")(routeOptions);
