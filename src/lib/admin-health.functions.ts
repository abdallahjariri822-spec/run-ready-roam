import { createServerFn } from "@tanstack/react-start";

/**
 * Startup readiness probe for the admin backend.
 * 1) Requires a valid admin session (returns a structured result, never throws).
 * 2) Validates required secrets (presence + format + project-ref match).
 * 3) Attempts a lightweight DB probe only if secrets are valid.
 */
export const pingAdminBackendFn = createServerFn({ method: "GET" }).handler(
  async () => {
    try {
      const { isAdminSessionValid } = await import("./admin-auth.server");
      const authed = await isAdminSessionValid();
      if (!authed) {
        return {
          ready: false as const,
          message: "الجلسة غير صالحة — سجّل الدخول مجدداً",
          hint: null,
          secrets: [],
        };
      }

      const { checkSecrets } = await import("@/lib/admin-health-helpers.server");
      const secrets = checkSecrets();
      if (!secrets.ok) {
        const critical = secrets.checks.find(
          (c) => c.name === "EXT_SUPABASE_SERVICE_ROLE_KEY" && !c.valid,
        );
        return {
          ready: false as const,
          message: critical
            ? `EXT_SUPABASE_SERVICE_ROLE_KEY: ${critical.reason}`
            : `فشل التحقق من الأسرار (${secrets.summary})`,
          hint: "افحص Secrets في إعدادات المشروع",
          secrets: secrets.checks,
        };
      }

      const { supabaseAdmin } = await import(
        "@/integrations/supabase-ext/client.server"
      );
      const { error } = await supabaseAdmin
        .from("client_registrations")
        .select("id", { count: "exact", head: true })
        .limit(1);
      if (error) {
        return {
          ready: false as const,
          message: error.message || "تعذّر الاتصال بالخادم",
          hint: (error as any).hint || null,
          secrets: secrets.checks,
        };
      }
      return {
        ready: true as const,
        message: "",
        hint: null,
        secrets: secrets.checks,
      };
    } catch (e: any) {
      return {
        ready: false as const,
        message: e?.message || "خطأ غير متوقع في الخادم",
        hint: null,
        secrets: [],
      };
    }
  },
);
