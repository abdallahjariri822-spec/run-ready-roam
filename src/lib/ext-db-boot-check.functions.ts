import { createServerFn } from "@tanstack/react-start";

/**
 * Admin-only boot-time connectivity check for EXT_SUPABASE_*.
 * Requires a valid admin session; unauthenticated callers get no
 * infrastructure details (host, HTTP codes, RLS probe results).
 * Returns only safe metadata — never the key values themselves.
 */
export const checkExtDbBootFn = createServerFn({ method: "GET" }).handler(
  async () => {
    const result = {
      authorized: false,
      hasUrl: false,
      hasPublishable: false,
      host: "",
      reachable: false,
      status: 0,
      latencyMs: 0,
      error: null as string | null,
      /** anon SELECT on client_registrations must be denied (401/403) */
      rlsProtected: false,
      rlsStatus: 0,
      rlsNote: "" as string,
      checkedAt: new Date().toISOString(),
    };

    const { isAdminSessionValid } = await import("./admin-auth.server");
    if (!(await isAdminSessionValid())) {
      result.error = "الجلسة غير صالحة — سجّل الدخول مجدداً";
      return result;
    }
    result.authorized = true;

    const url = process.env.EXT_SUPABASE_URL ?? "";
    const pub = process.env.EXT_SUPABASE_PUBLISHABLE_KEY ?? "";

    try {
      result.host = url ? new URL(url).host : "";
    } catch {}

    result.hasUrl = Boolean(url);
    result.hasPublishable = Boolean(pub);

    if (!url || !pub) {
      result.error = !url
        ? "EXT_SUPABASE_URL مفقود"
        : "EXT_SUPABASE_PUBLISHABLE_KEY مفقود";
      return result;
    }


    const t0 = Date.now();
    try {
      const res = await fetch(`${url}/rest/v1/`, {
        headers: { apikey: pub },
      });
      result.status = res.status;
      // PostgREST root returns 200 (or 404 on some setups) when auth is valid
      result.reachable = res.status === 200 || res.status === 404;
      if (!result.reachable) result.error = `HTTP ${res.status}`;
    } catch (e) {
      result.error = e instanceof Error ? e.message : String(e);
    }
    result.latencyMs = Date.now() - t0;

    // Security probe: anon must NOT be able to read client_registrations.
    try {
      const probe = await fetch(
        `${url}/rest/v1/client_registrations?select=id&limit=1`,
        { headers: { apikey: pub, Accept: "application/json" } },
      );
      result.rlsStatus = probe.status;
      if (probe.status === 401 || probe.status === 403) {
        result.rlsProtected = true;
        result.rlsNote = `قراءة العامة محجوبة (HTTP ${probe.status}) — إعداد آمن`;
      } else if (probe.status === 404) {
        result.rlsProtected = true;
        result.rlsNote = "الجدول غير مكشوف عبر الـ API — إعداد آمن";
      } else {
        result.rlsProtected = false;
        result.rlsNote = `تحذير: قراءة العامة مسموحة (HTTP ${probe.status})`;
      }
    } catch (e) {
      result.rlsStatus = 0;
      result.rlsNote = e instanceof Error ? e.message : String(e);
    }

    return result;
  },
);
