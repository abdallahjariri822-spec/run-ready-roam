import { createFileRoute } from "@tanstack/react-router";

const START_TIME = Date.now();

async function probeDatabase() {
  const start = Date.now();
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const { count, error } = await supabaseAdmin
      .from("client_registrations")
      .select("id", { count: "exact", head: true });

    // Detailed error stays server-side only — never returned to callers.
    if (error) console.error("[health] db probe failed:", error.message);

    return { ok: !error, latencyMs: Date.now() - start, count: count ?? 0 };
  } catch (e: any) {
    console.error("[health] db probe threw:", e?.message || e);
    return { ok: false, latencyMs: Date.now() - start, count: 0 };
  }
}


const healthRouteOptions: any = {
  server: {
    handlers: {
      GET: async () => {
        const db = await probeDatabase();
        const healthy = db.ok;
        const body = {
          status: healthy ? "healthy" : "unhealthy",
          timestamp: new Date().toISOString(),
          uptimeSeconds: Math.floor((Date.now() - START_TIME) / 1000),
          build: {
            id: (import.meta.env.VITE_BUILD_ID as string | undefined) ?? "development",
            time: (import.meta.env.VITE_BUILD_TIME as string | undefined) ?? null,
          },
          checks: { db },
        };

        return new Response(JSON.stringify(body), {
          status: healthy ? 200 : 503,
          headers: { "content-type": "application/json" },
        });
      },
      HEAD: async () => {
        const db = await probeDatabase();
        return new Response(null, {
          status: db.ok ? 200 : 503,
          headers: { "content-type": "application/json" },
        });
      },
    },
  },
};

export const Route = createFileRoute("/api/public/health")(healthRouteOptions);
