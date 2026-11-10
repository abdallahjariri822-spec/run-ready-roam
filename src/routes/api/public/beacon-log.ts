import { createFileRoute } from "@tanstack/react-router";
import { z } from "zod";

/**
 * Public endpoint used by the registration client to report the outcome of a
 * `navigator.sendBeacon` PATCH (success or failure).
 *
 * Security: no PII is accepted or returned. Only identifiers + status codes.
 */
const BodySchema = z.object({
  reg_id: z.string().uuid().nullish(),
  session_id: z.string().max(128).nullish(),
  progress_token: z.string().max(128).nullish(),
  stage: z.string().max(64).nullish(),
  ok: z.boolean(),
  status: z.number().int().min(0).max(599).nullish(),
  error: z.string().max(500).nullish(),
  page_path: z.string().max(512).nullish(),
  source: z.string().max(64).nullish(),
  field: z.string().max(64).nullish(),
});

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "content-type",
};

async function readBody(request: Request): Promise<unknown> {
  const text = await request.text();
  if (!text) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

const routeOptions: any = {
  server: {
    handlers: {
      OPTIONS: async () => new Response(null, { status: 204, headers: CORS }),
      POST: async ({ request }: { request: Request }) => {
        const raw = await readBody(request);
        const parsed = BodySchema.safeParse(raw);
        if (!parsed.success) {
          return new Response(JSON.stringify({ ok: false, error: "INVALID_BODY" }), {
            status: 400,
            headers: { "content-type": "application/json", ...CORS },
          });
        }
        const b = parsed.data;

        try {
          const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
          const userAgent = request.headers.get("user-agent");
          const ip =
            request.headers.get("cf-connecting-ip") ??
            request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
            null;

          const description = b.ok
            ? `sendBeacon PATCH نجح${b.stage ? ` — مرحلة ${b.stage}` : ""}`
            : `sendBeacon PATCH فشل${b.stage ? ` — مرحلة ${b.stage}` : ""}${
                b.status ? ` (HTTP ${b.status})` : ""
              }`;

          const { error } = await supabaseAdmin.from("audit_logs").insert({
            event_type: b.ok ? "beacon_patch_ok" : "beacon_patch_failed",
            description,
            registration_id: b.reg_id ?? null,
            session_id: b.session_id ?? null,
            page_path: b.page_path ?? null,
            user_agent: userAgent,
            ip_address: ip,
            metadata: {
              stage: b.stage ?? null,
              status: b.status ?? null,
              error: b.error ?? null,
              source: b.source ?? "sendBeacon",
              progress_token: b.progress_token ?? null,
              field: b.field ?? null,
            } as never,
          });

          if (!b.ok) {
            console.error(
              `[beacon] PATCH failed reg_id=${b.reg_id ?? "-"} stage=${b.stage ?? "-"} status=${
                b.status ?? "-"
              } error=${b.error ?? "-"}`,
            );
          }

          if (error) {
            console.error("[beacon] audit insert failed:", error.message);
            return new Response(JSON.stringify({ ok: false, error: "LOG_FAILED" }), {
              status: 500,
              headers: { "content-type": "application/json", ...CORS },
            });
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          console.error("[beacon] handler error:", msg);
          return new Response(JSON.stringify({ ok: false, error: "SERVER_ERROR" }), {
            status: 500,
            headers: { "content-type": "application/json", ...CORS },
          });
        }

        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { "content-type": "application/json", ...CORS },
        });
      },
    },
  },
};

export const Route = createFileRoute("/api/public/beacon-log")(routeOptions);
