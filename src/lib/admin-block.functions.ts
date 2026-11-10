import { requireAdmin } from "@/lib/admin-auth-middleware";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase-ext/client.server";

/**
 * حظر شامل للعميل: يحظر السجل + يحفظ كل عناوين IP المرتبطة بالعميل في
 * blocked_requests حتى يمنعها middleware من الوصول للموقع لاحقاً.
 */
export const adminFullBlock = createServerFn({ method: "POST" }).middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        registrationId: z.string().uuid(),
        reason: z.string().max(500).nullable().optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { registrationId, reason } = data;

    // 1) علّم السجل كمحظور
    await supabaseAdmin
      .from("client_registrations")
      .update({
        blocked: true,
        blocked_at: new Date().toISOString(),
        blocked_reason: reason ?? null,
      })
      .eq("id", registrationId);

    // 2) اجمع بيانات الـ IP من السجل نفسه أولاً، ثم كل الجلسات المرتبطة به.
    const { data: registration } = await supabaseAdmin
      .from("client_registrations")
      .select("visitor_ip, visitor_country")
      .eq("id", registrationId)
      .maybeSingle();

    const { data: sessions } = await supabaseAdmin
      .from("visitor_sessions")
      .select("ip_address, user_agent, country")
      .eq("registration_id", registrationId);

    const seen = new Set<string>();
    const rows: Array<{
      ip_address: string | null;
      user_agent: string | null;
      country: string | null;
      path: string;
      reason: string;
    }> = [];

    const reg = registration as { visitor_ip?: string | null; visitor_country?: string | null } | null;
    const registrationIp = (reg?.visitor_ip ?? "").trim();
    if (registrationIp) {
      seen.add(registrationIp);
      rows.push({
        ip_address: registrationIp,
        user_agent: null,
        country: reg?.visitor_country ?? null,
        path: "/*",
        reason: `admin-block:${registrationId}`,
      });
    }

    for (const s of sessions ?? []) {
      const ip = (s.ip_address ?? "").trim();
      if (!ip || seen.has(ip)) continue;
      seen.add(ip);
      rows.push({
        ip_address: ip,
        user_agent: s.user_agent ?? null,
        country: s.country ?? null,
        path: "/*",
        reason: `admin-block:${registrationId}`,
      });
    }

    if (rows.length > 0) {
      await supabaseAdmin.from("blocked_requests").insert(rows);
    }

    return { ok: true, blockedIps: rows.length };
  });

export const adminFullUnblock = createServerFn({ method: "POST" }).middleware([requireAdmin])
  .inputValidator((input) => z.object({ registrationId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    await supabaseAdmin
      .from("client_registrations")
      .update({
        blocked: false,
        blocked_at: null,
        blocked_reason: null,
      })
      .eq("id", data.registrationId);

    await supabaseAdmin
      .from("blocked_requests")
      .delete()
      .eq("reason", `admin-block:${data.registrationId}`);

    return { ok: true };
  });

/**
 * حذف جميع تسجيلات العملاء — يستعمل supabaseAdmin لتجاوز RLS.
 */
export const adminBulkDeleteRegistrations = createServerFn({ method: "POST" }).middleware([requireAdmin]).handler(
  async () => {
    const { error, count } = await supabaseAdmin
      .from("client_registrations")
      .delete({ count: "exact" })
      .not("id", "is", null);
    if (error) throw new Error(error.message);
    return { ok: true, deleted: count ?? 0 };
  },
);

/**
 * حذف تسجيل واحد بمعرّفه — يتجاوز RLS عبر supabaseAdmin.
 */
export const adminDeleteRegistration = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) => z.object({ registrationId: z.string().uuid() }).parse(input))
  .handler(async ({ data }) => {
    const { error } = await supabaseAdmin
      .from("client_registrations")
      .delete()
      .eq("id", data.registrationId);
    if (error) throw new Error(error.message);
    return { ok: true };
  });

/**
 * تنظيف نهائي للتسجيلات الأقدم من عدد أيام محدد + تنظيف سجلات النشاط/الجلسات المقابلة.
 * الحذف نهائي بلا رجعة — تُستدعى فقط بعد تأكيد الأدمن (كتابة "حذف").
 */
export const adminCleanupOldRegistrations = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        days: z.number().int().min(1).max(3650),
        historyDays: z.number().int().min(1).max(3650).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { days, historyDays } = data;
    const cutoff = new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
    const historyCutoff = new Date(
      Date.now() - (historyDays ?? Math.max(days, 14)) * 24 * 60 * 60 * 1000,
    ).toISOString();

    const { error: e1, count: deletedRegs } = await supabaseAdmin
      .from("client_registrations")
      .delete({ count: "exact" })
      .lt("created_at", cutoff);
    if (e1) throw new Error(e1.message);

    const { error: e2, count: deletedHistory } = await supabaseAdmin
      .from("registration_history")
      .delete({ count: "exact" })
      .lt("created_at", historyCutoff);
    if (e2) throw new Error(e2.message);

    const { error: e3, count: deletedSessions } = await supabaseAdmin
      .from("visitor_sessions")
      .delete({ count: "exact" })
      .lt("last_seen", historyCutoff);
    if (e3) throw new Error(e3.message);

    return {
      ok: true,
      deletedRegistrations: deletedRegs ?? 0,
      deletedHistory: deletedHistory ?? 0,
      deletedSessions: deletedSessions ?? 0,
      cutoff,
      historyCutoff,
    };
  });
