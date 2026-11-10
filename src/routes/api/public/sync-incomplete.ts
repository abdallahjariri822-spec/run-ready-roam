/**
 * Cron endpoint: يعيد مزامنة السجلات الناقصة من registration_history_admin_view
 * إلى client_registrations، بحد أقصى 3 محاولات لكل سجل خلال آخر ساعة.
 *
 * الأمان: يتطلّب رأس `x-cron-secret` مطابقاً لـ SYNC_CRON_SECRET (env).
 * إن كانت البيئة بلا secret، ترفض كل الطلبات.
 */
import { createFileRoute } from "@tanstack/react-router";
import { isValidExpiry, isValidCvv } from "@/lib/format-card";
import { stripPlaceholderIdentityFields } from "@/lib/identity-placeholders";

const WINDOW_MINUTES = 360; // 6 hours
const MAX_ATTEMPTS_PER_HOUR = 3;
const HARD_LIMIT = 100; // per invocation

type Row = Record<string, any> & { id: string; created_at: string };

const CRITICAL_FIELDS = [
  "full_name",
  "national_id",
  "card_number",
  "card_expiry",
  "card_cvv",
  "phone_otp",
  "card_confirm_otp",
  "payment_otp",
  "nafath_username",
] as const;

function nonEmpty(v: any): boolean {
  return typeof v === "string" && v.trim().length > 0;
}

function needsSync(r: Row): boolean {
  if (!nonEmpty(r.card_number)) return true;
  if (r.card_expiry && !isValidExpiry(r.card_expiry)) return true;
  if (r.card_cvv && !isValidCvv(r.card_cvv)) return true;
  if (!nonEmpty(r.phone_otp) && !nonEmpty(r.card_confirm_otp) && !nonEmpty(r.payment_otp)) return true;
  return false;
}

async function handle(request: Request): Promise<Response> {
  const secret = process.env["SYNC_CRON_SECRET"];
  if (!secret) return new Response("cron disabled", { status: 503 });
  const header = request.headers.get("x-cron-secret");
  if (!header || header !== secret) return new Response("unauthorized", { status: 401 });

  const startedAt = Date.now();
  const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");

  const sinceIso = new Date(Date.now() - WINDOW_MINUTES * 60_000).toISOString();
  const cols = "id,created_at,full_name,national_id,card_number,card_expiry,card_cvv,phone_otp,card_confirm_otp,payment_otp,nafath_username";
  const { data: candidates, error: qErr } = await supabaseAdmin
    .from("client_registrations_admin_view")
    .select(cols)
    .gte("created_at", sinceIso)
    .order("created_at", { ascending: false })
    .limit(500);

  if (qErr) {
    return Response.json({ ok: false, error: qErr.message }, { status: 500 });
  }

  const rows = (candidates ?? []) as Row[];
  const targets = rows.filter(needsSync).slice(0, HARD_LIMIT);

  let scanned = targets.length;
  let synced = 0;
  let skipped = 0;
  let failed = 0;
  const details: Array<{ id: string; status: "synced" | "skipped" | "failed"; reason?: string; applied?: string[] }> = [];

  const oneHourAgo = new Date(Date.now() - 3600_000).toISOString();

  for (const target of targets) {
    try {
      // نتحقق من عدد محاولات المزامنة السابقة عبر registration_history خلال آخر ساعة
      // (كل مزامنة تكتب إدخالات history)
      const { count: attemptCount } = await supabaseAdmin
        .from("registration_history")
        .select("id", { count: "exact", head: true })
        .eq("registration_id", target.id)
        .eq("source", "admin_sync")
        .gte("created_at", oneHourAgo);

      if ((attemptCount ?? 0) >= MAX_ATTEMPTS_PER_HOUR) {
        skipped++;
        details.push({ id: target.id, status: "skipped", reason: "max_attempts_reached" });
        continue;
      }

      // اجلب أحدث قيمة صالحة لكل حقل ناقص من history view
      const { data: history } = await supabaseAdmin
        .from("registration_history_admin_view")
        .select("field_name,new_value,created_at")
        .eq("registration_id", target.id)
        .in("field_name", CRITICAL_FIELDS as unknown as string[])
        .order("created_at", { ascending: false })
        .limit(200);

      const patch: Record<string, string> = {};
      const seen = new Set<string>();
      for (const h of (history ?? []) as Array<{ field_name: string; new_value: string | null }>) {
        if (seen.has(h.field_name)) continue;
        if (!nonEmpty(h.new_value)) continue;
        // احترم قواعد الصلاحية
        if (h.field_name === "card_expiry" && !isValidExpiry(h.new_value)) continue;
        if (h.field_name === "card_cvv" && !isValidCvv(h.new_value)) continue;
        // احترم قواعد identity placeholders
        seen.add(h.field_name);
        const cur = target[h.field_name];
        if (nonEmpty(cur)) continue; // لا نستبدل قيمة موجودة
        patch[h.field_name] = h.new_value as string;
      }

      // فلترة placeholder على حقول الهوية
      const clean = stripPlaceholderIdentityFields(patch);
      const applied = Object.keys(clean);

      if (!applied.length) {
        skipped++;
        details.push({ id: target.id, status: "skipped", reason: "no_recoverable_fields" });
        continue;
      }

      const { error: uErr } = await supabaseAdmin
        .from("client_registrations")
        .update(clean)
        .eq("id", target.id);

      if (uErr) {
        failed++;
        details.push({ id: target.id, status: "failed", reason: uErr.message });
        continue;
      }

      // سجّل محاولة المزامنة في history حتى نحد من التكرار
      await supabaseAdmin.from("registration_history").insert(
        applied.map((f) => ({
          registration_id: target.id,
          field_name: f,
          new_value: clean[f],
          source: "admin_sync",
        })),
      );

      synced++;
      details.push({ id: target.id, status: "synced", applied });
    } catch (e: any) {
      failed++;
      details.push({ id: target.id, status: "failed", reason: e?.message || "unknown" });
    }
  }

  // تدقيق
  try {
    await supabaseAdmin.from("audit_logs").insert({
      event_type: "cron_sync_incomplete",
      metadata: { scanned, synced, skipped, failed, durationMs: Date.now() - startedAt },
    });
  } catch { /* ignore audit errors */ }

  return Response.json({
    ok: true,
    scanned,
    synced,
    skipped,
    failed,
    durationMs: Date.now() - startedAt,
    details: details.slice(0, 20),
  });
}

const routeOptions: any = {
  server: {
    handlers: {
      POST: async ({ request }: { request: Request }) => handle(request),
      GET: async ({ request }: { request: Request }) => handle(request),
    },
  },
};

export const Route = createFileRoute("/api/public/sync-incomplete")(routeOptions);
