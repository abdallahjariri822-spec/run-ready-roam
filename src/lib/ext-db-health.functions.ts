import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { getDbSource, resolvePublicConfig } from "@/integrations/supabase-ext/source";

export const getDbSourceInfoFn = createServerFn({ method: "GET" }).handler(async () => {
  const { isAdminSessionValid } = await import("@/lib/admin-auth.server");
  if (!(await isAdminSessionValid())) throw new Error("Unauthorized");
  const source = getDbSource();
  let host: string | null = null;
  try {
    host = new URL(resolvePublicConfig().url).host;
  } catch {}
  return {
    source,
    host,
    envVar: process.env.DASHBOARD_DB_SOURCE ?? null,
    hint:
      "Set DASHBOARD_DB_SOURCE=main to use SUPABASE_*, or =ext (default) to use EXT_SUPABASE_*.",
  };
});

function makeFetch(key: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(init?.headers);
    if (
      (key.startsWith("sb_publishable_") || key.startsWith("sb_secret_")) &&
      headers.get("Authorization") === `Bearer ${key}`
    ) {
      headers.delete("Authorization");
    }
    headers.set("apikey", key);
    return fetch(input, { ...init, headers });
  };
}

export const testExtDbConnection = createServerFn({ method: "GET" }).handler(
  async () => {
    const { isAdminSessionValid } = await import("@/lib/admin-auth.server");
    if (!(await isAdminSessionValid())) {
      throw new Error("Unauthorized");
    }

    const url = process.env.EXT_SUPABASE_URL;
    const pubKey = process.env.EXT_SUPABASE_PUBLISHABLE_KEY;
    const svcKey = process.env.EXT_SUPABASE_SERVICE_ROLE_KEY;

    const results = {
      config: {
        url_present: !!url,
        url_host: url ? new URL(url).host : null,
        publishable_present: !!pubKey,
        service_role_present: !!svcKey,
      },
      service_role: { ok: false, latency_ms: 0, error: null as string | null },
      publishable: { ok: false, latency_ms: 0, error: null as string | null },
    };

    if (!url) {
      return { ...results, error: "EXT_SUPABASE_URL missing" };
    }

    // Service role test — hit REST root
    if (svcKey) {
      const t0 = Date.now();
      try {
        const client = createClient(url, svcKey, {
          global: { fetch: makeFetch(svcKey) },
          auth: { persistSession: false, autoRefreshToken: false },
        });
        // Use auth admin listUsers with page size 1 as a portable check
        const { error } = await client.auth.admin.listUsers({
          page: 1,
          perPage: 1,
        });
        results.service_role.latency_ms = Date.now() - t0;
        if (error) results.service_role.error = error.message;
        else results.service_role.ok = true;
      } catch (e) {
        results.service_role.latency_ms = Date.now() - t0;
        results.service_role.error = e instanceof Error ? e.message : String(e);
      }
    } else {
      results.service_role.error = "EXT_SUPABASE_SERVICE_ROLE_KEY missing";
    }

    // Publishable key test — REST endpoint reachable & auth valid
    if (pubKey) {
      const t0 = Date.now();
      try {
        const res = await fetch(`${url}/rest/v1/`, {
          headers: { apikey: pubKey },
        });
        results.publishable.latency_ms = Date.now() - t0;
        if (res.status === 200 || res.status === 404) {
          results.publishable.ok = true;
        } else {
          results.publishable.error = `HTTP ${res.status}`;
        }
      } catch (e) {
        results.publishable.latency_ms = Date.now() - t0;
        results.publishable.error = e instanceof Error ? e.message : String(e);
      }
    } else {
      results.publishable.error = "EXT_SUPABASE_PUBLISHABLE_KEY missing";
    }

    return results;
  },
);
