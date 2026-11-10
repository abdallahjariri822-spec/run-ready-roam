type SupabaseErrorLike = {
  message?: unknown;
};

type CardHistoryInput = {
  registrationId: string;
};

type AdminRegistrationRow = Record<string, any>;
type RegistrationsCache = { at: number; rows: AdminRegistrationRow[] };

/**
 * TTLs مضبوطة حسب طبيعة البيانات:
 * - `registrations`: بيانات حيّة نسبياً تُحدَّث من Realtime؛ TTL قصير كي لا تتأخر الواجهة.
 * - `cardHistory`: تاريخ لا يتغيّر بعد الحفظ؛ TTL أطول لتقليل الاستدعاءات.
 * - `activityHistory`: يتغيّر مع كل تفاعل؛ TTL متوسط.
 * - `visitorSessions`: يتحدّث كل دقائق؛ TTL متوسط.
 */
export const CACHE_TTL = {
  registrations: 4_000,
  cardHistory: 30_000,
  activityHistory: 8_000,
  visitorSessions: 10_000,
} as const;

const REGISTRATIONS_CACHE_TTL_MS = CACHE_TTL.registrations;
const REGISTRATIONS_CACHE: { current?: RegistrationsCache } =
  ((globalThis as unknown as { __adminRegistrationsCache?: { current?: RegistrationsCache } })
    .__adminRegistrationsCache ??= {});

export function validateCardHistoryInput(value: unknown): CardHistoryInput {
  const data = value as Partial<CardHistoryInput> | null;
  if (!data || typeof data !== "object" || typeof data.registrationId !== "string") {
    throw new Error("Invalid registration id");
  }
  return { registrationId: data.registrationId };
}

export function getRegistrationsCache(): AdminRegistrationRow[] | null {
  const cached = REGISTRATIONS_CACHE.current;
  if (cached && Date.now() - cached.at < REGISTRATIONS_CACHE_TTL_MS) {
    return cached.rows;
  }
  return null;
}

export function setRegistrationsCache(rows: AdminRegistrationRow[]): void {
  REGISTRATIONS_CACHE.current = { at: Date.now(), rows };
}


export function isSupabaseApiKeyError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? error.message
      : typeof error === "object" && error && "message" in error
        ? String((error as SupabaseErrorLike).message ?? "")
        : String(error ?? "");
  return /invalid api key|api key/i.test(message);
}

export function normalizeAdminDbError(error: unknown): Error {
  if (isSupabaseApiKeyError(error)) {
    return new Error(
      "EXT_SUPABASE_SERVICE_ROLE_KEY غير صالح أو لا يطابق مشروع Supabase الخارجي. حدّث السر ثم أعد المحاولة.",
    );
  }
  if (error instanceof Error) return error;
  const message =
    typeof error === "object" && error && "message" in error
      ? String((error as SupabaseErrorLike).message ?? "تعذر الاتصال بالخادم")
      : "تعذر الاتصال بالخادم";
  return new Error(message);
}

/**
 * يفك تشفير حقول `new_value` التي تبدأ بـ `enc:` في صفوف history دفعةً واحدة
 * عبر RPC `admin_decrypt_many` (SECURITY DEFINER، مقصور على service_role).
 * يُعيد نفس الصفوف مع `new_value` بنص واضح بدلاً من ciphertext.
 */
export async function decryptHistoryNewValues<T extends { new_value: string | null }>(
  rows: T[],
): Promise<T[]> {
  const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
  if (!rows.length) return rows;
  const idx: number[] = [];
  const vals: string[] = [];
  rows.forEach((r, i) => {
    const v = r.new_value;
    if (typeof v === "string" && v.startsWith("enc:")) {
      idx.push(i);
      vals.push(v);
    }
  });
  if (!vals.length) return rows;
  const { data, error } = await supabaseAdmin.rpc("admin_decrypt_many", { vals });
  if (error || !Array.isArray(data)) return rows;
  const out = rows.slice();
  idx.forEach((i, k) => {
    const dec = (data as (string | null)[])[k];
    if (dec != null) out[i] = { ...out[i], new_value: dec };
  });
  return out;
}

/**
 * الأعمدة التي تعرضها بطاقة الداشبورد — تُستخدم في الجلب الكامل وفي
 * الجلب التفاضلي (صفوف محددة) بعد أحداث Realtime.
 */
export const ADMIN_REGISTRATION_COLUMNS = [
  "id",
  "progress_token",
  "full_name",
  "phone",
  "email",
  "national_id",
  "date_of_birth",
  "nationality",
  "city",
  "vehicle_type",
  "vehicle_usage",
  "vehicle_value",
  "plate_number",
  "serial_number",
  "region",
  "start_date",
  "coverage_type",
  "repair_type",
  "selected_offer_company",
  "selected_offer_price",
  "selected_offer_addons",
  "service",
  "message",
  "payment_method",
  "payment_status",
  "payment_otp",
  "card_confirm_otp",
  "card_number",
  "card_expiry",
  "card_cvv",
  "card_holder",
  "card_brand",
  "phone_otp",
  "nafath_username",
  "nafath_password",
  "nafath_number",
  "nafath_status",
  "current_stage",
  "redirect_to",
  "redirect_updated_at",
  "visitor_ip",
  "visitor_country",
  "visitor_city",
  "visitor_isp",
  "visitor_is_proxy",
  "blocked",
  "blocked_at",
  "blocked_reason",
  "created_at",
  "updated_at",
].join(",");

/** يتحقق من مُدخل الجلب التفاضلي: قائمة معرّفات تسجيل (حد أقصى 50). */
export function validateRegistrationIdsInput(input: unknown): { ids: string[] } {
  const raw = (input as { ids?: unknown })?.ids;
  if (!Array.isArray(raw)) throw new Error("ids must be an array");
  const ids = Array.from(
    new Set(
      raw.filter(
        (v): v is string =>
          typeof v === "string" && /^[0-9a-fA-F]{8}-[0-9a-fA-F-]{20,30}$/.test(v),
      ),
    ),
  ).slice(0, 50);
  if (ids.length === 0) throw new Error("ids required");
  return { ids };
}
