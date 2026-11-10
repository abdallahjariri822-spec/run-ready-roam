import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/admin-auth-middleware";

const SECURITY_TYPES = [
  "admin_login_failed",
  "admin_login_rate_limited",
  "admin_login_misconfigured",
  "admin_access_denied",
  "admin_recovery_denied",
  "admin_login_success",
];

export type WindowStats = {
  failedLogins: number;
  rateLimited: number;
  accessDenied: number;
  recoveryDenied: number;
  successfulLogins: number;
  total: number;
  topDeniedPaths: Array<{ path: string; count: number }>;
  topIps: Array<{ ip: string; count: number }>;
};

export type SecuritySummary = {
  last24h: WindowStats;
  last7d: WindowStats;
  lastEventAt: string | null;
  error: string | null;
};

type Row = {
  created_at: string;
  event_type: string;
  page_path: string | null;
  ip_address: string | null;
  metadata: Record<string, unknown> | null;
};

function topOf(map: Map<string, number>, key: "path" | "ip", limit = 5) {
  return Array.from(map.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([k, count]) => ({ [key]: k, count })) as never;
}

function summarize(rows: Row[]): WindowStats {
  const stats: WindowStats = {
    failedLogins: 0,
    rateLimited: 0,
    accessDenied: 0,
    recoveryDenied: 0,
    successfulLogins: 0,
    total: rows.length,
    topDeniedPaths: [],
    topIps: [],
  };
  const paths = new Map<string, number>();
  const ips = new Map<string, number>();

  for (const r of rows) {
    switch (r.event_type) {
      case "admin_login_failed":
        stats.failedLogins++;
        break;
      case "admin_login_rate_limited":
        stats.rateLimited++;
        break;
      case "admin_access_denied":
        stats.accessDenied++;
        break;
      case "admin_recovery_denied":
        stats.recoveryDenied++;
        break;
      case "admin_login_success":
        stats.successfulLogins++;
        break;
      default:
        break;
    }

    if (r.event_type === "admin_login_success") continue;

    const meta = (r.metadata ?? {}) as Record<string, unknown>;
    const fnName = typeof meta["fn"] === "string" ? (meta["fn"] as string) : null;
    const path = fnName ?? r.page_path ?? "غير معروف";
    paths.set(path, (paths.get(path) ?? 0) + 1);

    const ip = (typeof meta["ip"] === "string" ? (meta["ip"] as string) : null) ?? r.ip_address;
    if (ip) ips.set(ip, (ips.get(ip) ?? 0) + 1);
  }

  stats.topDeniedPaths = topOf(paths, "path");
  stats.topIps = topOf(ips, "ip");
  return stats;
}

export const getSecuritySummaryFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<SecuritySummary> => {
    const empty = (): WindowStats => ({
      failedLogins: 0,
      rateLimited: 0,
      accessDenied: 0,
      recoveryDenied: 0,
      successfulLogins: 0,
      total: 0,
      topDeniedPaths: [],
      topIps: [],
    });

    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      const since7d = new Date(Date.now() - 7 * 86_400_000).toISOString();
      const since24h = new Date(Date.now() - 86_400_000).toISOString();

      const { data, error } = await supabaseAdmin
        .from("audit_logs")
        .select("created_at,event_type,page_path,ip_address,metadata")
        .in("event_type", SECURITY_TYPES)
        .gte("created_at", since7d)
        .order("created_at", { ascending: false })
        .limit(5000);

      if (error) {
        return { last24h: empty(), last7d: empty(), lastEventAt: null, error: error.message };
      }

      const rows = (data ?? []) as Row[];
      const recent = rows.filter((r) => r.created_at >= since24h);

      return {
        last24h: summarize(recent),
        last7d: summarize(rows),
        lastEventAt: rows[0]?.created_at ?? null,
        error: null,
      };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { last24h: empty(), last7d: empty(), lastEventAt: null, error: msg };
    }
  });
