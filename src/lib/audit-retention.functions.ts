import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";

/** Default retention window in days for regular audit rows. */
export const DEFAULT_RETENTION_DAYS = 90;
/** Security events are kept longer for compliance reviews. */
export const SECURITY_RETENTION_DAYS = 365;

const SECURITY_TYPES = [
  "admin_login_failed",
  "admin_login_rate_limited",
  "admin_login_misconfigured",
  "admin_access_denied",
  "admin_recovery_denied",
  "admin_login_success",
];

function cutoffIso(days: number): string {
  return new Date(Date.now() - days * 86_400_000).toISOString();
}

export type RetentionStats = {
  total: number;
  expiring: number;
  securityExpiring: number;
  archived: number | null;
  retentionDays: number;
  securityRetentionDays: number;
  error: string | null;
};

async function countRows(
  build: (q: any) => any,
): Promise<number> {
  const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
  const q = build(supabaseAdmin.from("audit_logs").select("id", { count: "exact", head: true }));
  const { count, error } = await q;
  if (error) throw new Error(error.message);
  return count ?? 0;
}

export const getRetentionStatsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<RetentionStats> => {
    const base: RetentionStats = {
      total: 0,
      expiring: 0,
      securityExpiring: 0,
      archived: null,
      retentionDays: DEFAULT_RETENTION_DAYS,
      securityRetentionDays: SECURITY_RETENTION_DAYS,
      error: null,
    };
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      base.total = await countRows((q) => q);
      base.expiring = await countRows((q) =>
        q.lt("created_at", cutoffIso(DEFAULT_RETENTION_DAYS)).not("event_type", "in", `(${SECURITY_TYPES.join(",")})`),
      );
      base.securityExpiring = await countRows((q) =>
        q.lt("created_at", cutoffIso(SECURITY_RETENTION_DAYS)).in("event_type", SECURITY_TYPES),
      );

      const { count, error } = await supabaseAdmin
        .from("audit_logs_archive")
        .select("id", { count: "exact", head: true });
      base.archived = error ? null : (count ?? 0);
      return base;
    } catch (e) {
      base.error = e instanceof Error ? e.message : String(e);
      return base;
    }
  });

export type RetentionRunResult = {
  archived: number;
  deleted: number;
  mode: "archive" | "delete";
  error: string | null;
};

/**
 * Applies the retention policy: rows older than the window are copied into
 * `audit_logs_archive` (mode=archive) and then removed from `audit_logs`.
 */
export const runRetentionFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({
        mode: z.enum(["archive", "delete"]).optional(),
        batch: z.number().int().min(1).max(5000).optional(),
      })
      .optional()
      .parse(i),
  )
  .handler(async ({ data }): Promise<RetentionRunResult> => {
    const mode = data?.mode ?? "archive";
    const batch = data?.batch ?? 1000;
    const result: RetentionRunResult = { archived: 0, deleted: 0, mode, error: null };
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");

      const { data: expired, error: selErr } = await supabaseAdmin
        .from("audit_logs")
        .select("*")
        .or(
          [
            `and(created_at.lt.${cutoffIso(DEFAULT_RETENTION_DAYS)},event_type.not.in.(${SECURITY_TYPES.join(",")}))`,
            `and(created_at.lt.${cutoffIso(SECURITY_RETENTION_DAYS)},event_type.in.(${SECURITY_TYPES.join(",")}))`,
          ].join(","),
        )
        .order("created_at", { ascending: true })
        .limit(batch);

      if (selErr) {
        result.error = selErr.message;
        return result;
      }
      const rows = (expired ?? []) as Array<Record<string, unknown>>;
      if (rows.length === 0) return result;

      if (mode === "archive") {
        const { error: insErr } = await supabaseAdmin
          .from("audit_logs_archive")
          .upsert(rows as never, { onConflict: "id" });
        if (insErr) {
          result.error = `الأرشفة فشلت (شغّل supabase/audit-retention.sql): ${insErr.message}`;
          return result;
        }
        result.archived = rows.length;
      }

      const ids = rows.map((r) => r["id"]);
      const { error: delErr } = await supabaseAdmin.from("audit_logs").delete().in("id", ids as never[]);
      if (delErr) {
        result.error = delErr.message;
        return result;
      }
      result.deleted = ids.length;
      return result;
    } catch (e) {
      result.error = e instanceof Error ? e.message : String(e);
      return result;
    }
  });
