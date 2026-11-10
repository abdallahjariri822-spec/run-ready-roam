import { requireAdmin } from "@/lib/admin-auth-middleware";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { supabaseAdmin } from "@/integrations/supabase-ext/client.server";

/**
 * قراءة registration_history للوحة الأدمن.
 * تُستدعى من مكوّنات الأدمن (CardsStrip, OtpHistory, CardHistory, VisitorTimeline)
 * بعد إغلاق قراءة الجدول لـ anon من Supabase.
 */
export const listRegistrationHistoryFn = createServerFn({ method: "GET" }).middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        registrationId: z.string().min(1),
        // اختياري: اقرأ history لعدة تسجيلات مرتبطة (نفس العميل عند إعادة الإرسال)
        registrationIds: z.array(z.string().min(1)).max(5000).optional(),
        fields: z.array(z.string()).max(50).optional(),
        limit: z.number().int().min(1).max(2000).optional(),
        offset: z.number().int().min(0).max(100000).optional(),
        order: z.enum(["asc", "desc"]).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const ids =
      data.registrationIds && data.registrationIds.length > 0
        ? Array.from(new Set([data.registrationId, ...data.registrationIds]))
        : [data.registrationId];
    const ascending = (data.order ?? "asc") === "asc";
    const limit = data.limit ?? 100;
    const offset = data.offset ?? 0;
    // Per-chunk cap: fetch enough rows so the merged slice still contains
    // `offset+limit` items. Bounded to avoid pulling multi-thousand tails.
    const perChunkCap = Math.min(offset + limit, 2000);
    const chunks: string[][] = [];
    for (let i = 0; i < ids.length; i += 200) chunks.push(ids.slice(i, i + 200));

    const resultSets = await Promise.all(
      chunks.map(async (chunk) => {
        let q = supabaseAdmin
          .from("registration_history_admin_view")
          .select("id, registration_id, field_name, old_value, new_value, created_at")
          .in("registration_id", chunk);
        if (data.fields && data.fields.length > 0) q = q.in("field_name", data.fields);
        const { data: rows, error } = await q
          .order("created_at", { ascending })
          .range(0, perChunkCap - 1);
        if (error) throw error;
        return rows ?? [];
      }),
    );

    const rows = resultSets
      .flat()
      .sort((a, b) => {
        const diff = new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
        return ascending ? diff : -diff;
      })
      .slice(offset, offset + limit);
    const list = (rows ?? []) as { new_value: string | null }[];
    // فك تشفير القيم المخزّنة كنص مشفّر "enc:..." حتى تظهر للأدمن واضحة
    const idx: number[] = [];
    const vals: string[] = [];
    list.forEach((r, i) => {
      const v = r.new_value;
      if (typeof v === "string" && v.startsWith("enc:")) {
        idx.push(i);
        vals.push(v);
      }
    });
    if (vals.length) {
      const { data: dec } = await supabaseAdmin.rpc("admin_decrypt_many", { vals });
      if (Array.isArray(dec)) {
        idx.forEach((i, k) => {
          const v = (dec as (string | null)[])[k];
          if (v != null) (list[i] as { new_value: string | null }).new_value = v;
        });
      }
    }
    return list as typeof rows;
  });

/** قراءة nafath_send_history للوحة الأدمن. */
export const listNafathHistoryFn = createServerFn({ method: "GET" }).middleware([requireAdmin])
  .inputValidator((input) =>
    z
      .object({
        registrationId: z.string().min(1),
        limit: z.number().int().min(1).max(100).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { data: rows, error } = await supabaseAdmin
      .from("nafath_send_history")
      .select("id, nafath_number, status, reason, created_at")
      .eq("registration_id", data.registrationId)
      .order("created_at", { ascending: false })
      .limit(data.limit ?? 5);
    if (error) throw error;
    return rows ?? [];
  });

/** حذف كل سجل nafath_send_history لتسجيل معيّن (إجراء أدمن). */
export const deleteNafathHistoryFn = createServerFn({ method: "POST" }).middleware([requireAdmin])
  .inputValidator((input) =>
    z.object({ registrationId: z.string().min(1) }).parse(input),
  )
  .handler(async ({ data }) => {
    const { error } = await supabaseAdmin
      .from("nafath_send_history")
      .delete()
      .eq("registration_id", data.registrationId);
    if (error) throw error;
    return { ok: true };
  });
