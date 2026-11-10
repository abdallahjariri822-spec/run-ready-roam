// Server-only admin client for the external Supabase project.
// SECURITY: never import from client-reachable modules at top level. Load
// with `await import("@/integrations/supabase-ext/client.server")` inside
// server-fn handlers.
import { createClient } from "@supabase/supabase-js";
import { resolveAdminConfig } from "./source";

function isNewSupabaseApiKey(v: string): boolean {
  return v.startsWith("sb_publishable_") || v.startsWith("sb_secret_");
}

function createSupabaseFetch(supabaseKey: string): typeof fetch {
  return (input, init) => {
    const headers = new Headers(
      typeof Request !== "undefined" && input instanceof Request
        ? input.headers
        : undefined,
    );
    if (init?.headers) {
      new Headers(init.headers).forEach((v, k) => headers.set(k, v));
    }
    if (
      isNewSupabaseApiKey(supabaseKey) &&
      headers.get("Authorization") === `Bearer ${supabaseKey}`
    ) {
      headers.delete("Authorization");
    }
    headers.set("apikey", supabaseKey);
    return fetch(input, { ...init, headers });
  };
}

function createAdminClient() {
  const { url, serviceKey } = resolveAdminConfig();
  if (!/^https:\/\//.test(url)) {
    throw new Error("[supabase-ext] URL is missing or not an https URL.");
  }
  if (serviceKey.length < 20) {
    throw new Error("[supabase-ext] service role key is not configured.");
  }
  return createClient(url, serviceKey, {
    global: { fetch: createSupabaseFetch(serviceKey) },
    auth: {
      storage: undefined,
      persistSession: false,
      autoRefreshToken: false,
    },
  });
}

let _admin: ReturnType<typeof createAdminClient> | undefined;

export const supabaseExtAdmin = new Proxy(
  {} as ReturnType<typeof createAdminClient>,
  {
    get(_, prop, receiver) {
      if (!_admin) _admin = createAdminClient();
      return Reflect.get(_admin, prop, receiver);
    },
  },
);

// Alias for imports expecting `supabaseAdmin`
export const supabaseAdmin = supabaseExtAdmin;
