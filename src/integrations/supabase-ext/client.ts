// Browser Supabase client for the dashboard.
// Source is chosen at runtime by DASHBOARD_DB_SOURCE (see ./source.ts).
import { createClient } from "@supabase/supabase-js";
import { resolvePublicConfig } from "./source";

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

function createSupabaseExtClient() {
  const { url, publishableKey } = resolvePublicConfig();
  return createClient(url, publishableKey, {
    global: { fetch: createSupabaseFetch(publishableKey) },
    auth: {
      storage: typeof window !== "undefined" ? localStorage : undefined,
      persistSession: true,
      autoRefreshToken: true,
    },
  });
}

let _client: ReturnType<typeof createSupabaseExtClient> | undefined;

export const supabaseExt = new Proxy(
  {} as ReturnType<typeof createSupabaseExtClient>,
  {
    get(_, prop, receiver) {
      if (!_client) _client = createSupabaseExtClient();
      return Reflect.get(_client, prop, receiver);
    },
  },
);

// Alias for imports expecting `supabase`
export const supabase = supabaseExt;
