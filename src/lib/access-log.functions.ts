import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export type AccessAttemptRow = {
  id: string;
  createdAt: string;
  kind: "honeypot" | "login_page" | "failed_login";
  ip: string | null;
  path: string | null;
  userAgent: string | null;
  deviceType: string | null;
  os: string | null;
  browser: string | null;
  isBot: boolean;
  reason: string | null;
  notified: boolean;
  suppressed: boolean;
};

export const listAccessAttemptsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z
      .object({
        kind: z.enum(["honeypot", "login_page", "failed_login", "all"]).optional(),
        ip: z.string().max(64).optional(),
        sinceMinutes: z.number().int().min(1).max(60 * 24 * 30).optional(),
        limit: z.number().int().min(1).max(500).optional(),
      })
      .optional()
      .parse(i),
  )
  .handler(async ({ data }): Promise<{ rows: AccessAttemptRow[]; error: string | null }> => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      let q = supabaseAdmin
        .from("access_attempts")
        .select(
          "id,created_at,kind,ip,path,user_agent,device_type,os,browser,is_bot,reason,notified,suppressed",
        )
        .order("created_at", { ascending: false })
        .limit(data?.limit ?? 200);

      if (data?.kind && data.kind !== "all") q = q.eq("kind", data.kind);
      if (data?.ip) q = q.eq("ip", data.ip);
      if (data?.sinceMinutes) {
        const since = new Date(Date.now() - data.sinceMinutes * 60_000).toISOString();
        q = q.gte("created_at", since);
      }

      const { data: rows, error } = await q;
      if (error) return { rows: [], error: error.message };

      const mapped: AccessAttemptRow[] = (rows ?? []).map((r: any) => ({
        id: r.id,
        createdAt: r.created_at,
        kind: r.kind,
        ip: r.ip ?? null,
        path: r.path ?? null,
        userAgent: r.user_agent ?? null,
        deviceType: r.device_type ?? null,
        os: r.os ?? null,
        browser: r.browser ?? null,
        isBot: !!r.is_bot,
        reason: r.reason ?? null,
        notified: !!r.notified,
        suppressed: !!r.suppressed,
      }));

      return { rows: mapped, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[access-log] list failed:", msg);
      return { rows: [], error: msg };
    }
  });

export const listTelegramFailuresFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .inputValidator((i) =>
    z.object({ limit: z.number().int().min(1).max(200).optional() }).optional().parse(i),
  )
  .handler(async ({ data }) => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      const { data: rows, error } = await supabaseAdmin
        .from("telegram_alert_failures")
        .select("id,created_at,attempts,last_error,status_code,message")
        .order("created_at", { ascending: false })
        .limit(data?.limit ?? 50);
      if (error) return { rows: [] as any[], error: error.message };
      return { rows: rows ?? [], error: null as string | null };
    } catch (e) {
      return { rows: [] as any[], error: e instanceof Error ? e.message : String(e) };
    }
  });
