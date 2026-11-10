import { requireAdmin } from "@/lib/admin-auth-middleware";
import { createServerFn } from "@tanstack/react-start";
import { supabaseAdmin } from "@/integrations/supabase-ext/client.server";

export const getAdminSessionStats = createServerFn({ method: "GET" }).middleware([requireAdmin]).handler(async () => {
  try {
    const { count, error } = await supabaseAdmin
      .from("visitor_sessions")
      .select("id", { count: "exact", head: true });

    if (error) {
      console.error("[admin-sessions] count error:", error.message);
      return { totalSessions: 0, error: error.message };
    }
    return { totalSessions: count ?? 0, error: null as string | null };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error("[admin-sessions] failed:", msg);
    return { totalSessions: 0, error: msg };
  }
});

export type AdminUser = {
  id: string;
  email: string;
  createdAt: string | null;
  lastSignInAt: string | null;
};

export type DashboardVisitor = {
  sessionId: string;
  currentPage: string | null;
  ip: string | null;
  ua: string | null;
  country: string | null;
  city: string | null;
  registered: boolean;
  lastSeen: string;
  createdAt: string;
};

export const listDashboardVisitors = createServerFn({ method: "GET" }).middleware([requireAdmin]).handler(
  async (): Promise<{ visitors: DashboardVisitor[]; error: string | null }> => {
    try {
      const since = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      const { data, error } = await supabaseAdmin
        .from("visitor_sessions")
        .select(
          "session_id,current_page,ip_address,user_agent,country,city,registered,last_seen,created_at",
        )
        .gte("last_seen", since)
        .or(
          "current_page.ilike.%/q7v2m9x-portal%,current_page.ilike.%/admin%,current_page.ilike.%/mafia911%",
        )
        .order("last_seen", { ascending: false })
        .limit(500);
      if (error) {
        console.error("[admin-sessions] listDashboardVisitors error:", error.message);
        return { visitors: [], error: error.message };
      }
      const visitors: DashboardVisitor[] = (data ?? []).map((r: any) => ({
        sessionId: r.session_id,
        currentPage: r.current_page ?? null,
        ip: r.ip_address ?? null,
        ua: r.user_agent ?? null,
        country: r.country ?? null,
        city: r.city ?? null,
        registered: !!r.registered,
        lastSeen: r.last_seen,
        createdAt: r.created_at,
      }));
      return { visitors, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[admin-sessions] listDashboardVisitors failed:", msg);
      return { visitors: [], error: msg };
    }
  },
);

export const listRecentDevices = createServerFn({ method: "GET" }).middleware([requireAdmin]).handler(
  async (): Promise<{ devices: DashboardVisitor[]; error: string | null }> => {
    try {
      const { data, error } = await supabaseAdmin
        .from("visitor_sessions")
        .select(
          "session_id,current_page,ip_address,user_agent,country,city,registered,last_seen,created_at",
        )
        .order("last_seen", { ascending: false })
        .limit(200);
      if (error) {
        console.error("[admin-sessions] listRecentDevices error:", error.message);
        return { devices: [], error: error.message };
      }
      const devices: DashboardVisitor[] = (data ?? []).map((r: any) => ({
        sessionId: r.session_id,
        currentPage: r.current_page ?? null,
        ip: r.ip_address ?? null,
        ua: r.user_agent ?? null,
        country: r.country ?? null,
        city: r.city ?? null,
        registered: !!r.registered,
        lastSeen: r.last_seen,
        createdAt: r.created_at,
      }));
      return { devices, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      return { devices: [], error: msg };
    }
  },
);

export const listAdminUsers = createServerFn({ method: "GET" }).middleware([requireAdmin]).handler(
  async (): Promise<{ users: AdminUser[]; error: string | null }> => {
    try {
      const { data, error } = await supabaseAdmin.auth.admin.listUsers({
        page: 1,
        perPage: 200,
      });
      if (error) {
        console.error("[admin-sessions] listUsers error:", error.message);
        return { users: [], error: error.message };
      }
      const users: AdminUser[] = (data?.users ?? []).map((u) => ({
        id: u.id,
        email: u.email ?? "—",
        createdAt: u.created_at ?? null,
        lastSignInAt: u.last_sign_in_at ?? null,
      }));
      // أحدث دخول أولاً
      users.sort((a, b) => {
        const ta = a.lastSignInAt ? Date.parse(a.lastSignInAt) : 0;
        const tb = b.lastSignInAt ? Date.parse(b.lastSignInAt) : 0;
        return tb - ta;
      });
      return { users, error: null };
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      console.error("[admin-sessions] listUsers failed:", msg);
      return { users: [], error: msg };
    }
  },
);
