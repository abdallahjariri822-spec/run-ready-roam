import { requireAdmin } from "@/lib/admin-auth-middleware";
import { createServerFn } from "@tanstack/react-start";
import {
  ADMIN_REGISTRATION_COLUMNS,
  decryptHistoryNewValues,
  isSupabaseApiKeyError,
  normalizeAdminDbError,
  validateCardHistoryInput,
  validateRegistrationIdsInput,
} from "@/lib/admin-registration-helpers";

type CardHistoryRow = {
  registration_id: string;
  field_name: string;
  new_value: string | null;
  created_at: string;
};

type ActivityHistoryRow = {
  registration_id: string;
  created_at: string;
};

type VisitorSessionRow = {
  registration_id: string | null;
  ip_address: string | null;
  country: string | null;
  created_at: string;
  last_seen: string;
};

type RegistrationWithVisitorMeta = {
  id: string;
  created_at: string;
  visitor_ip?: string | null;
  visitor_country?: string | null;
  visitor_city?: string | null;
  visitor_isp?: string | null;
  visitor_is_proxy?: boolean | null;
};

type AdminRegistrationRow = Record<string, any>;

export const listClientRegistrationsFn = createServerFn({ method: "GET" }).middleware([requireAdmin]).handler(async () => {
  try {
  const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");

  const PAGE_SIZE = 1000;
  // نجلب فقط الأعمدة التي تعرضها بطاقة الداشبورد (ItemCardData) لتقليل حمولة الاستجابة
  // بدل select("*") الذي يجلب كل أعمدة العرض بما فيها ما لا نستخدمه (مثل updated_at).
  const REGISTRATION_COLUMNS = ADMIN_REGISTRATION_COLUMNS;
  const fetchAllRegistrations = async (): Promise<AdminRegistrationRow[]> => {
    const all: AdminRegistrationRow[] = [];
    let from = 0;
    // PostgREST يرجّع 1000 صف افتراضياً؛ لذلك نستخدم range صريح حتى لا يثبت العدّاد عند 1000.
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const to = from + PAGE_SIZE - 1;
      const { data, error } = await supabaseAdmin
        .from("client_registrations_admin_view")
        .select(REGISTRATION_COLUMNS)
        .order("created_at", { ascending: false })
        .order("id", { ascending: false })
        .range(from, to);


      if (error) {
        console.error("[admin-registrations] registrations page failed", {
          from,
          to,
          code: (error as any)?.code,
          status: (error as any)?.status,
          message: (error as any)?.message,
          details: (error as any)?.details,
          hint: (error as any)?.hint,
        });
        throw normalizeAdminDbError(error);
      }

      const page = (data ?? []) as AdminRegistrationRow[];
      all.push(...page);
      if (page.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return all;
  };

  const registrations = await fetchAllRegistrations();
  const ids = registrations.map((row) => row.id).filter(Boolean);
  if (ids.length === 0) {
    return registrations;
  }

  // Batch .in() queries to avoid URL length limits (Supabase 400 Bad Request beyond ~8KB)
  const CHUNK = 200;
  const chunks: string[][] = [];
  for (let i = 0; i < ids.length; i += CHUNK) chunks.push(ids.slice(i, i + CHUNK));

  const runBatched = async <T>(
    label: string,
    runner: (chunk: string[], index: number) => PromiseLike<{ data: T[] | null; error: any }>,
  ): Promise<T[]> => {
    const results = await Promise.all(
      chunks.map(async (chunk, index) => {
        try {
          const res = await runner(chunk, index);
          if (res.error) {
            console.error(
              `[admin-registrations] ${label} batch #${index + 1}/${chunks.length} failed`,
              {
                chunkSize: chunk.length,
                firstId: chunk[0],
                lastId: chunk[chunk.length - 1],
                code: (res.error as any)?.code,
                status: (res.error as any)?.status,
                message: (res.error as any)?.message,
                details: (res.error as any)?.details,
                hint: (res.error as any)?.hint,
              },
            );
            throw res.error;
          }
          return (res.data ?? []) as T[];
        } catch (err) {
          console.error(
            `[admin-registrations] ${label} batch #${index + 1}/${chunks.length} threw`,
            { chunkSize: chunk.length, firstId: chunk[0], error: (err as any)?.message ?? err },
          );
          throw err;
        }
      }),
    );
    return results.flat();
  };

  // نجلب سجل البطاقات بترقيم صفحات صريح داخل كل chunk حتى نتجاوز الحد الافتراضي
  // لـ PostgREST (عادة 1000 صف) ولا يُقتطع أي محاولة قديمة بصمت. الترتيب تصاعدي
  // حسب created_at ليطابق العدّاد في الواجهة ومنطق التصدير.
  const historySource = await runBatched<CardHistoryRow>("card_history", async (chunk) => {
    const all: CardHistoryRow[] = [];
    let from = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const to = from + PAGE_SIZE - 1;
      const res = await supabaseAdmin
        .from("registration_history_admin_view")
        .select("registration_id, field_name, new_value, created_at")
        .in("registration_id", chunk)
        .in("field_name", ["card_number", "card_holder", "card_expiry", "card_cvv", "card_brand"])
        .order("created_at", { ascending: true })
        .order("registration_id", { ascending: true })
        .range(from, to);
      if (res.error) return { data: null, error: res.error };
      const page = (res.data ?? []) as CardHistoryRow[];
      all.push(...page);
      if (page.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return { data: all, error: null };
  });


  const decryptedHistory = await decryptHistoryNewValues(historySource);

  // activity_history: نُرقّم صفحات كل chunk حتى لا نصطدم بسقف PostgREST (1000 صف)
  // عند الضغط — وإلا تختفي أحدث نشاطات بعض التسجيلات صمتاً فيتشوّه الترتيب.
  const activityHistory = await runBatched<ActivityHistoryRow>("activity_history", async (chunk) => {
    const all: ActivityHistoryRow[] = [];
    let from = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const to = from + PAGE_SIZE - 1;
      const res = await supabaseAdmin
        .from("registration_history")
        .select("registration_id, created_at")
        .in("registration_id", chunk)
        .order("created_at", { ascending: false })
        .range(from, to);
      if (res.error) return { data: null, error: res.error };
      const page = (res.data ?? []) as ActivityHistoryRow[];
      all.push(...page);
      if (page.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return { data: all, error: null };
  });

  // Latest visitor session per registration (for IP + country)
  // نجلب الجلسات المرتبطة بالتسجيلات مباشرة عبر chunks — يضمن أن كل
  // تسجيل يحصل على IP/دولة حتى عند وجود آلاف الجلسات، بدون سقف عام.
  // ترقيم الصفحات ضروري: بدون .range() يُقتطع الاستعلام عند 1000 صف،
  // فتفقد بعض التسجيلات ضمن نفس الدفعة بيانات الزائر (IP/الدولة) بصمت.
  const linkedVisitorRows = await runBatched<VisitorSessionRow>("visitor_sessions_linked", async (chunk) => {
    const all: VisitorSessionRow[] = [];
    let from = 0;
    // eslint-disable-next-line no-constant-condition
    while (true) {
      const to = from + PAGE_SIZE - 1;
      const res = await supabaseAdmin
        .from("visitor_sessions")
        .select("registration_id, ip_address, country, created_at, last_seen")
        .in("registration_id", chunk)
        .order("last_seen", { ascending: false })
        .range(from, to);
      if (res.error) return { data: null, error: res.error };
      const page = (res.data ?? []) as VisitorSessionRow[];
      all.push(...page);
      if (page.length < PAGE_SIZE) break;
      from += PAGE_SIZE;
    }
    return { data: all, error: null };
  });

  // جلسات غير مربوطة خلال آخر 30 دقيقة — للمطابقة التقريبية بالزمن فقط.
  const unlinkedSince = new Date(Date.now() - 30 * 60 * 1000).toISOString();
  const { data: unlinkedRows, error: unlinkedError } = await supabaseAdmin
    .from("visitor_sessions")
    .select("registration_id, ip_address, country, created_at, last_seen")
    .is("registration_id", null)
    .gte("last_seen", unlinkedSince)
    .order("last_seen", { ascending: false })
    .limit(500);

  if (unlinkedError) throw normalizeAdminDbError(unlinkedError);

  const visitorByRegistration = new Map<string, { ip: string | null; country: string | null }>();
  const unlinkedVisitors = ((unlinkedRows ?? []) as VisitorSessionRow[]).filter(
    (row) => row.ip_address || row.country,
  );

  for (const row of linkedVisitorRows) {
    if (!row.registration_id) continue;
    if (visitorByRegistration.has(row.registration_id)) continue;
    visitorByRegistration.set(row.registration_id, {
      ip: row.ip_address ?? null,
      country: row.country ?? null,
    });
  }

  const historyByRegistration = new Map<string, CardHistoryRow[]>();
  for (const row of decryptedHistory) {
    const list = historyByRegistration.get(row.registration_id) ?? [];
    list.push(row);
    historyByRegistration.set(row.registration_id, list);
  }

  const latestActivityByRegistration = new Map<string, string>();
  for (const row of (activityHistory ?? []) as ActivityHistoryRow[]) {
    if (!latestActivityByRegistration.has(row.registration_id)) {
      latestActivityByRegistration.set(row.registration_id, row.created_at);
    }
  }

  const rows: AdminRegistrationRow[] = registrations
    .map((row): AdminRegistrationRow => {
      const registration = row as RegistrationWithVisitorMeta;
      const linkedVisitor = visitorByRegistration.get(row.id);
      const createdAt = Date.parse(row.created_at);
      const nearbyVisitor = unlinkedVisitors.find((visitor) => {
        const candidates = [visitor.last_seen, visitor.created_at]
          .map((value) => (value ? Date.parse(value) : NaN))
          .filter((value) => Number.isFinite(value));
        return candidates.some((value) => Math.abs(createdAt - value) <= 5 * 60 * 1000);
      });

      return {
        ...row,
        admin_activity_at: latestActivityByRegistration.get(row.id) ?? row.created_at,
        card_history: historyByRegistration.get(row.id) ?? [],
        visitor_ip: registration.visitor_ip ?? linkedVisitor?.ip ?? nearbyVisitor?.ip_address ?? null,
        visitor_country:
          registration.visitor_country ?? linkedVisitor?.country ?? nearbyVisitor?.country ?? null,
      };
    })
    .sort((a, b) => {
      const diff = Date.parse(b.created_at) - Date.parse(a.created_at);
      if (diff !== 0) return diff;
      return a.id < b.id ? 1 : a.id > b.id ? -1 : 0;
    });

  return rows;
  } catch (error) {
    const normalized = normalizeAdminDbError(error);
    return {
      ok: false as const,
      code: isSupabaseApiKeyError(error) ? "INVALID_API_KEY" : "ADMIN_DB_ERROR",
      error: normalized.message,
    };
  }
});

export const countClientRegistrationsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
      const { count, error } = await supabaseAdmin
        .from("client_registrations_admin_view")
        .select("*", { count: "exact", head: true });

      if (error) throw normalizeAdminDbError(error);
      return { count: count ?? 0 };
    } catch (error) {
      const normalized = normalizeAdminDbError(error);
      return {
        ok: false as const,
        code: isSupabaseApiKeyError(error) ? "INVALID_API_KEY" : "ADMIN_DB_ERROR",
        error: normalized.message,
      };
    }
  });

export const getRegistrationCardHistoryFn = createServerFn({ method: "GET" }).middleware([requireAdmin])
  .inputValidator(validateCardHistoryInput)
  .handler(async ({ data: input }) => {
    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    const { data, error } = await supabaseAdmin
      .from("registration_history_admin_view")
      .select("field_name, new_value, created_at")
      .eq("registration_id", input.registrationId)
      .in("field_name", ["card_number", "card_holder", "card_expiry", "card_cvv", "card_brand"])
      .order("created_at", { ascending: true });

    if (error) throw normalizeAdminDbError(error);
    return await decryptHistoryNewValues(
      (data ?? []) as { field_name: string; new_value: string | null; created_at: string }[],
    );
  });


/**
 * جلب تفاضلي: يرجّع الصفوف المفكوكة (decrypted) لمعرّفات محددة فقط بدل
 * إعادة جلب القائمة كاملة بعد كل حدث Realtime.
 */
export const getRegistrationsByIdsFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator(validateRegistrationIdsInput)
  .handler(async ({ data: input }) => {
    try {
      const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");

      const { data, error } = await supabaseAdmin
        .from("client_registrations_admin_view")
        .select(ADMIN_REGISTRATION_COLUMNS)
        .in("id", input.ids);
      if (error) throw normalizeAdminDbError(error);

      const rows = (data ?? []) as AdminRegistrationRow[];
      if (rows.length === 0) return rows;

      const [historyRes, activityRes] = await Promise.all([
        supabaseAdmin
          .from("registration_history_admin_view")
          .select("registration_id, field_name, new_value, created_at")
          .in("registration_id", input.ids)
          .in("field_name", ["card_number", "card_holder", "card_expiry", "card_cvv", "card_brand"])
          .order("created_at", { ascending: true }),
        supabaseAdmin
          .from("registration_history")
          .select("registration_id, created_at")
          .in("registration_id", input.ids)
          .order("created_at", { ascending: false }),
      ]);
      if (historyRes.error) throw normalizeAdminDbError(historyRes.error);
      if (activityRes.error) throw normalizeAdminDbError(activityRes.error);

      const history = await decryptHistoryNewValues(
        (historyRes.data ?? []) as CardHistoryRow[],
      );
      const historyByRegistration = new Map<string, CardHistoryRow[]>();
      for (const row of history) {
        const list = historyByRegistration.get(row.registration_id) ?? [];
        list.push(row);
        historyByRegistration.set(row.registration_id, list);
      }
      const latestActivity = new Map<string, string>();
      for (const row of (activityRes.data ?? []) as ActivityHistoryRow[]) {
        if (!latestActivity.has(row.registration_id)) {
          latestActivity.set(row.registration_id, row.created_at);
        }
      }

      return rows.map((row) => ({
        ...row,
        admin_activity_at: latestActivity.get(row.id) ?? row.created_at,
        card_history: historyByRegistration.get(row.id) ?? [],
      }));
    } catch (error) {
      const normalized = normalizeAdminDbError(error);
      return {
        ok: false as const,
        code: isSupabaseApiKeyError(error) ? "INVALID_API_KEY" : "ADMIN_DB_ERROR",
        error: normalized.message,
      };
    }
  });
