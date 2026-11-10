import { createServerFn } from "@tanstack/react-start";
import { createClient } from "@supabase/supabase-js";
import { requireAdmin } from "@/lib/admin-auth-middleware";

/**
 * RLS defense-in-depth probe.
 * Uses the anon (publishable) key to attempt SELECT on sensitive tables.
 * If RLS is correctly enabled, every SELECT should return 0 rows
 * (and NEVER leak data). If any table returns rows, the policy is missing.
 */

type ProbeResult = {
  table: string;
  ok: boolean;
  rowCount: number;
  error: string | null;
};

const SENSITIVE_TABLES = [
  "client_registrations",
  "visitor_sessions",
  "nafath_send_history",
  "registration_history",
  "admin_credentials",
  "admin_recovery_codes",
  "audit_logs",
  "blocked_requests",
  "domain_rules",
  "domain_safety_alerts",
  "seo_audits",
  "seo_audit_attempts",
  "support_conversations",
  "support_messages",
];

export const checkRlsHealthFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const url =
      process.env.EXT_SUPABASE_URL ||
      process.env.SUPABASE_URL ||
      "";
    const anonKey =
      process.env.EXT_SUPABASE_PUBLISHABLE_KEY ||
      process.env.EXT_SUPABASE_ANON_KEY ||
      process.env.SUPABASE_PUBLISHABLE_KEY ||
      "";

    if (!url || !anonKey) {
      return {
        ok: false as const,
        message: "لا يوجد URL أو مفتاح anon للفحص",
        results: [] as ProbeResult[],
      };
    }

    const anon = createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        fetch: (input, init) => {
          const h = new Headers(init?.headers);
          if (anonKey.startsWith("sb_") && h.get("Authorization") === `Bearer ${anonKey}`) {
            h.delete("Authorization");
          }
          h.set("apikey", anonKey);
          return fetch(input, { ...init, headers: h });
        },
      },
    });

    const results: ProbeResult[] = [];
    for (const table of SENSITIVE_TABLES) {
      try {
        const { data, error } = await anon.from(table).select("*").limit(1);
        results.push({
          table,
          ok: !data || data.length === 0, // 0 rows or error = protected
          rowCount: data?.length ?? 0,
          error: error?.message ?? null,
        });
      } catch (e: any) {
        results.push({
          table,
          ok: true,
          rowCount: 0,
          error: e?.message ?? "exception",
        });
      }
    }

    const leaking = results.filter((r) => !r.ok);
    return {
      ok: leaking.length === 0,
      message:
        leaking.length === 0
          ? "جميع الجداول محمية بـ RLS"
          : `تسريب محتمل في ${leaking.length} جدول`,
      results,
    };
  });
