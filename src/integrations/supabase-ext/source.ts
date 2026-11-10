// Central resolver for the dashboard's DB source.
// Toggle via env `DASHBOARD_DB_SOURCE` = "ext" (default) | "main".
// - "ext"  → uses EXT_SUPABASE_* (external / customer DB)
// - "main" → uses SUPABASE_*    (Lovable Cloud primary DB)
//
// Browser code can also set VITE_DASHBOARD_DB_SOURCE for the client build.

const FALLBACK_EXT_URL = "https://mbmkwmzuzbqktjnsopvp.supabase.co";
const FALLBACK_EXT_PUBLISHABLE_KEY =
  "sb_publishable_iw2tQfEkoMilQdeiOD2c-g_NpcxoNCV";

export type DbSource = "ext" | "main";

function readEnv(name: string): string | undefined {
  if (typeof process !== "undefined" && process.env && process.env[name]) {
    return process.env[name];
  }
  if (typeof import.meta !== "undefined") {
    const v = (import.meta as any).env?.[name];
    if (v) return v;
  }
  return undefined;
}

export function getDbSource(): DbSource {
  const raw = (
    readEnv("DASHBOARD_DB_SOURCE") ||
    readEnv("VITE_DASHBOARD_DB_SOURCE") ||
    "ext"
  )
    .toLowerCase()
    .trim();
  return raw === "main" ? "main" : "ext";
}

export function resolvePublicConfig(): { url: string; publishableKey: string; source: DbSource } {
  const source = getDbSource();
  if (source === "main") {
    const url = readEnv("SUPABASE_URL") || readEnv("VITE_SUPABASE_URL");
    const key =
      readEnv("SUPABASE_PUBLISHABLE_KEY") ||
      readEnv("VITE_SUPABASE_PUBLISHABLE_KEY") ||
      readEnv("SUPABASE_ANON_KEY") ||
      readEnv("VITE_SUPABASE_ANON_KEY");
    if (!url || !key) {
      throw new Error(
        "[db-source] DASHBOARD_DB_SOURCE=main but SUPABASE_URL / SUPABASE_PUBLISHABLE_KEY are missing.",
      );
    }
    return { url, publishableKey: key, source };
  }
  const url = readEnv("EXT_SUPABASE_URL") || FALLBACK_EXT_URL;
  const key = readEnv("EXT_SUPABASE_PUBLISHABLE_KEY") || FALLBACK_EXT_PUBLISHABLE_KEY;
  return { url, publishableKey: key, source };
}

export function resolveAdminConfig(): { url: string; serviceKey: string; source: DbSource } {
  const source = getDbSource();
  if (source === "main") {
    const url = readEnv("SUPABASE_URL");
    const key =
      readEnv("SUPABASE_SERVICE_ROLE_KEY") || readEnv("SB_SERVICE_ROLE_KEY");
    if (!url || !key) {
      throw new Error(
        "[db-source] DASHBOARD_DB_SOURCE=main but SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY are missing.",
      );
    }
    return { url, serviceKey: key, source };
  }
  const url = readEnv("EXT_SUPABASE_URL") || FALLBACK_EXT_URL;
  const key =
    readEnv("EXT_SUPABASE_SERVICE_ROLE_KEY") ||
    readEnv("SB_SERVICE_ROLE_KEY") ||
    readEnv("SUPABASE_SERVICE_ROLE_KEY");
  if (!key) {
    throw new Error("[db-source] EXT_SUPABASE_SERVICE_ROLE_KEY is not configured.");
  }
  return { url, serviceKey: key, source };
}
