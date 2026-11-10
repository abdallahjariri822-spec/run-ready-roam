import { createFileRoute } from "@tanstack/react-router";

// JSON health snapshot for monitoring/curl. Admin-only: the handler
// validates the httpOnly admin session cookie before returning any data.
export const Route = createFileRoute("/mafia911/health.json")({
  server: {
    handlers: {
      GET: async () => {
        const headers = {
          "cache-control": "no-store, no-cache, must-revalidate, max-age=0",
          "content-type": "application/json; charset=utf-8",
          "x-robots-tag": "noindex, nofollow",
        };

        try {
          const { isAdminSessionValid } = await import("@/lib/admin-auth.server");
          const authed = await isAdminSessionValid();
          if (!authed) {
            return Response.json(
              { ok: false, error: "UNAUTHORIZED_ADMIN" },
              { status: 401, headers },
            );
          }

          const { checkSecrets } = await import("@/lib/admin-health-helpers.server");
          const secrets = checkSecrets();

          let dbOk = false;
          let dbError: string | null = null;
          let dbLatencyMs = 0;
          if (secrets.ok) {
            try {
              const { supabaseAdmin } = await import(
                "@/integrations/supabase-ext/client.server"
              );
              const t0 = Date.now();
              const { error } = await supabaseAdmin
                .from("client_registrations")
                .select("id", { count: "exact", head: true })
                .limit(1);
              dbLatencyMs = Date.now() - t0;
              if (error) dbError = error.message;
              else dbOk = true;
            } catch (e) {
              dbError = e instanceof Error ? e.message : String(e);
            }
          } else {
            dbError = "secrets_invalid";
          }

          const { getRecentServerFnErrors } = await import(
            "@/lib/server-fn-error-store.server"
          );
          const recentErrors = getRecentServerFnErrors(10);

          const body = {
            ok: dbOk && secrets.ok && recentErrors.length === 0,
            checkedAt: new Date().toISOString(),
            buildId: import.meta.env.VITE_BUILD_ID ?? "development",
            serverTime: Date.now(),
            auth: { ok: true },
            secrets,
            database: { ok: dbOk, error: dbError, latencyMs: dbLatencyMs },
            recentErrorsCount: recentErrors.length,
            recentErrors,
          };
          return Response.json(body, { status: 200, headers });
        } catch (e) {
          return Response.json(
            {
              ok: false,
              error: e instanceof Error ? e.message : "unknown",
            },
            { status: 500, headers },
          );
        }
      },
    },
  },
});
