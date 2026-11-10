import { createServerFn } from "@tanstack/react-start";
import {
  getRequestHeader,
  getRequestIP,
  setResponseStatus,
  setResponseHeader,
} from "@tanstack/react-start/server";
import { createClient } from "@supabase/supabase-js";

import { requireAdmin } from "@/lib/admin-auth-middleware";
import type { Database } from "@/integrations/supabase/types";

// Best-effort in-memory rate limiting. Per-worker only (not distributed);
// stops a single caller from spamming this endpoint within a warm worker.
// Two layers:
//  1) Global cool-down between successful runs (protects the target host).
//  2) Sliding-window per-key limits (per admin identity + per IP).
const GLOBAL_MIN_INTERVAL_MS = 30_000;
const WINDOW_MS = 5 * 60_000; // 5 minutes
const MAX_PER_IDENTITY = 5;   // max audits per identity per window
const MAX_PER_IP = 5;         // max audits per IP per window
let lastRunAt = 0;

const hits = new Map<string, number[]>();
function recordAndCheck(key: string, max: number, now: number): { ok: boolean; retryAfter: number } {
  const arr = (hits.get(key) ?? []).filter((t) => now - t < WINDOW_MS);
  if (arr.length >= max) {
    const retryAfter = Math.ceil((WINDOW_MS - (now - arr[0])) / 1000);
    hits.set(key, arr);
    return { ok: false, retryAfter };
  }
  arr.push(now);
  hits.set(key, arr);
  // Opportunistic GC to prevent unbounded growth.
  if (hits.size > 1000) {
    for (const [k, v] of hits) {
      const filtered = v.filter((t) => now - t < WINDOW_MS);
      if (filtered.length === 0) hits.delete(k);
      else hits.set(k, filtered);
    }
  }
  return { ok: true, retryAfter: 0 };
}

type AuditOutcome = "allowed" | "throttled" | "error" | "unauthorized";

function serviceRoleClient() {
  return createClient<Database>(
    process.env.SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false, autoRefreshToken: false } },
  );
}

async function persistAuditAttempt(entry: {
  outcome: AuditOutcome;
  admin_identity: string;
  ip: string | null;
  user_agent: string | null;
  detail?: string;
  duration_ms?: number;
}) {
  try {
    const admin = serviceRoleClient() as any;
    // Table is not in generated Database types (managed manually).
    await admin.from("seo_audit_attempts").insert({
      outcome: entry.outcome,
      admin_identity: entry.admin_identity,
      ip: entry.ip,
      user_agent: entry.user_agent,
      detail: entry.detail ?? null,
      duration_ms: entry.duration_ms ?? null,
    });
  } catch {
    // Never let audit persistence break the request; stdout log still fires.
  }
}

function logSeoAuditAttempt(entry: {
  outcome: AuditOutcome;
  admin_identity: string;
  ip: string | null;
  user_agent: string | null;
  detail?: string;
  duration_ms?: number;
}) {
  // Structured stdout log — captured by server-function-logs and searchable
  // by the "SEO_AUDIT_ATTEMPT" tag. Also persisted to the database so admins
  // can review the trail in the dashboard.
  try {
    console.log(
      "SEO_AUDIT_ATTEMPT",
      JSON.stringify({ ts: new Date().toISOString(), ...entry }),
    );
  } catch {
    // never let logging break the request
  }
  // Fire-and-forget DB write.
  void persistAuditAttempt(entry);
}


function collectCallerMeta() {
  let ip: string | null = null;
  let ua: string | null = null;
  try {
    ip = getRequestIP({ xForwardedFor: true }) ?? null;
  } catch {}
  try {
    ua = getRequestHeader("user-agent") ?? null;
  } catch {}
  return { ip, ua };
}

/**
 * Run an SEO audit against the canonical host and persist the result.
 * Admin-only + throttled. Every attempt is audit-logged.
 */
export const runSeoAuditFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async () => {
    const started = Date.now();
    const { ip, ua } = collectCallerMeta();

    // Defense-in-depth: middleware already gated on the admin cookie, but
    // re-verify here so a misconfiguration or middleware regression cannot
    // silently expose this endpoint. Any unauthorized call short-circuits
    // with a real 401 Response — the handler body never runs.
    const { isAdminSessionValid } = await import("./admin-auth.server");
    const authorized = await isAdminSessionValid().catch(() => false);
    if (!authorized) {
      logSeoAuditAttempt({
        outcome: "unauthorized",
        admin_identity: "anonymous",
        ip,
        user_agent: ua,
        detail: "admin session invalid or missing",
      });
      setResponseStatus(401);
      setResponseHeader("cache-control", "no-store");
      setResponseHeader("www-authenticate", 'AdminSession realm="mafia911"');
      throw new Response("Unauthorized", {
        status: 401,
        headers: {
          "cache-control": "no-store",
          "www-authenticate": 'AdminSession realm="mafia911"',
        },
      });
    }

    // requireAdmin gates on the admin cookie session; there is a single
    // admin identity for this dashboard.
    const adminIdentity = "admin-session";

    const now = Date.now();

    // Layer 1: global cool-down (successful runs only mark lastRunAt).
    if (now - lastRunAt < GLOBAL_MIN_INTERVAL_MS) {
      const retryAfter = Math.ceil((GLOBAL_MIN_INTERVAL_MS - (now - lastRunAt)) / 1000);
      logSeoAuditAttempt({
        outcome: "throttled",
        admin_identity: adminIdentity,
        ip,
        user_agent: ua,
        detail: `global_cooldown retry_after_s=${retryAfter}`,
      });
      setResponseStatus(429);
      setResponseHeader("retry-after", String(retryAfter));
      throw new Error(`SEO audit throttled. Try again in ${retryAfter}s.`);
    }

    // Layer 2: per-identity sliding window.
    const identityCheck = recordAndCheck(`id:${adminIdentity}`, MAX_PER_IDENTITY, now);
    if (!identityCheck.ok) {
      logSeoAuditAttempt({
        outcome: "throttled",
        admin_identity: adminIdentity,
        ip,
        user_agent: ua,
        detail: `identity_limit retry_after_s=${identityCheck.retryAfter}`,
      });
      setResponseStatus(429);
      setResponseHeader("retry-after", String(identityCheck.retryAfter));
      throw new Error(`Too many audits for this admin. Try again in ${identityCheck.retryAfter}s.`);
    }

    // Layer 3: per-IP sliding window (when IP is known).
    if (ip) {
      const ipCheck = recordAndCheck(`ip:${ip}`, MAX_PER_IP, now);
      if (!ipCheck.ok) {
        logSeoAuditAttempt({
          outcome: "throttled",
          admin_identity: adminIdentity,
          ip,
          user_agent: ua,
          detail: `ip_limit retry_after_s=${ipCheck.retryAfter}`,
        });
        setResponseStatus(429);
        setResponseHeader("retry-after", String(ipCheck.retryAfter));
        throw new Error(`Too many audits from your IP. Try again in ${ipCheck.retryAfter}s.`);
      }
    }

    lastRunAt = now;

    logSeoAuditAttempt({
      outcome: "allowed",
      admin_identity: adminIdentity,
      ip,
      user_agent: ua,
    });

    try {
      const host = process.env.VITE_CANONICAL_HOST || "";
      const { runAudit } = await import("./seo-audit.server");
      const result = await runAudit(host);

      const admin = serviceRoleClient();

      const { error } = await admin.from("seo_audits").insert({
        ran_at: result.ran_at,
        target_host: result.target_host,
        pages_checked: result.pages_checked,
        passed: result.passed,
        issues_count: result.issues_count,
        summary: JSON.stringify(result.summary),
        page_results: result.page_results as unknown as Database["public"]["Tables"]["seo_audits"]["Insert"]["page_results"],
      });
      if (error) throw new Error(`insert failed: ${error.message}`);
      return {
        passed: result.passed,
        pages_checked: result.pages_checked,
        issues_count: result.issues_count,
        summary: result.summary,
      };
    } catch (e) {
      logSeoAuditAttempt({
        outcome: "error",
        admin_identity: adminIdentity,
        ip,
        user_agent: ua,
        detail: e instanceof Error ? e.message : String(e),
        duration_ms: Date.now() - started,
      });
      throw e;
    }
  });


/** Admin read: last 30 audits. */
export const listSeoAuditsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const admin = serviceRoleClient();
    const { data, error } = await admin
      .from("seo_audits")
      .select("*")
      .order("ran_at", { ascending: false })
      .limit(30);
    if (error) throw new Error(error.message);
    return data ?? [];
  });

export type SeoAuditAttemptRow = {
  id: number;
  attempted_at: string;
  outcome: AuditOutcome;
  admin_identity: string;
  ip: string | null;
  user_agent: string | null;
  detail: string | null;
  duration_ms: number | null;
};

/** Admin read: recent SEO audit attempts (audit trail). */
export const listSeoAuditAttemptsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<SeoAuditAttemptRow[]> => {
    const admin = serviceRoleClient() as any;
    const { data, error } = await admin
      .from("seo_audit_attempts")
      .select("id, attempted_at, outcome, admin_identity, ip, user_agent, detail, duration_ms")
      .order("attempted_at", { ascending: false })
      .limit(200);
    if (error) {
      // Table missing → return empty so UI can prompt the operator to run the migration.
      if (/does not exist|relation .* does not exist/i.test(error.message)) return [];
      throw new Error(error.message);
    }
    return (data ?? []) as SeoAuditAttemptRow[];
  });
