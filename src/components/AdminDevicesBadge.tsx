import { useEffect, useRef, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { supabase } from "@/integrations/supabase-ext/client";
import {
  getAdminSessionStats,
  listAdminUsers,
  listDashboardVisitors,
  type AdminUser,
  type DashboardVisitor,
} from "@/lib/admin-sessions.functions";
import { Monitor, Users, ChevronDown, Copy, Check, Search, X, LogOut } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { toast } from "sonner";

const PRESENCE_CHANNEL = "admin-presence-v1";

type AdminPeer = {
  key: string;
  email: string;
  userId: string | null;
  ua: string;
  ip: string;
  at: number;
};

function parseDevice(ua: string): { os: string; browser: string } {
  if (!ua) return { os: "—", browser: "—" };
  let os = "—";
  if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Mac OS X/i.test(ua)) os = "macOS";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Linux/i.test(ua)) os = "Linux";

  let browser = "متصفح";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\//i.test(ua)) browser = "Opera";
  else if (/Chrome\//i.test(ua) && !/Edg\/|OPR\//i.test(ua)) browser = "Chrome";
  else if (/Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua) && !/Chrome\//i.test(ua)) browser = "Safari";
  return { os, browser };
}

function pluralAr(n: number, one: string, two: string, few: string, many: string): string {
  if (n === 0) return many;
  if (n === 1) return one;
  if (n === 2) return two;
  if (n >= 3 && n <= 10) return few;
  return many;
}

function timeAgo(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const s = Math.floor(diff / 1000);

  if (s < 5) return "الآن";
  if (s < 60) {
    return `منذ ${s} ${pluralAr(s, "ثانية", "ثانيتين", "ثوانٍ", "ثانية")}`;
  }
  const m = Math.floor(s / 60);
  const rs = s % 60;
  if (m < 60) {
    const mPart = `${m} ${pluralAr(m, "دقيقة", "دقيقتين", "دقائق", "دقيقة")}`;
    if (rs === 0) return `منذ ${mPart}`;
    const sPart = `${rs} ${pluralAr(rs, "ثانية", "ثانيتين", "ثوانٍ", "ثانية")}`;
    return `منذ ${mPart} و${sPart}`;
  }
  const h = Math.floor(m / 60);
  const rm = m % 60;
  const hPart = `${h} ${pluralAr(h, "ساعة", "ساعتين", "ساعات", "ساعة")}`;
  if (rm === 0) return `منذ ${hPart}`;
  const mPart = `${rm} ${pluralAr(rm, "دقيقة", "دقيقتين", "دقائق", "دقيقة")}`;
  return `منذ ${hPart} و${mPart}`;
}

export function AdminDevicesBadge() {
  const [peers, setPeers] = useState<AdminPeer[]>([]);
  const [totalSessions, setTotalSessions] = useState<number | null>(null);
  const [, setTick] = useState(0);
  const fetchStats = useServerFn(getAdminSessionStats);

  const channelRef = useRef<ReturnType<typeof supabase.channel> | null>(null);
  const myPeerKeyRef = useRef<string>("");
  const [signingOut, setSigningOut] = useState<string | null>(null);
  const [tab, setTab] = useState<"online" | "all" | "devices">("devices");
  const [allUsers, setAllUsers] = useState<AdminUser[]>([]);
  const [allUsersErr, setAllUsersErr] = useState<string | null>(null);
  const fetchAllUsers = useServerFn(listAdminUsers);
  const [visitors, setVisitors] = useState<DashboardVisitor[]>([]);
  const [visitorsErr, setVisitorsErr] = useState<string | null>(null);
  const fetchVisitors = useServerFn(listDashboardVisitors);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      const vRes = await fetchVisitors().then(
        (value) => ({ status: "fulfilled" as const, value }),
        (reason) => ({ status: "rejected" as const, reason }),
      );
      if (cancelled) return;
      if (vRes.status === "fulfilled" && vRes.value) {
        setVisitors(Array.isArray(vRes.value.visitors) ? vRes.value.visitors : []);
        setVisitorsErr(vRes.value.error ?? null);
      } else if (vRes.status === "rejected") {
        const msg = vRes.reason instanceof Error ? vRes.reason.message : "تعذر تحميل الزوار";
        setVisitorsErr(msg);
      }
    };
    void load();
    const t = window.setInterval(() => void load(), 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [fetchVisitors]);

  useEffect(() => {
    if (tab !== "all" || allUsers.length > 0) return;
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetchAllUsers();
        if (cancelled) return;
        setAllUsers(Array.isArray(res.users) ? res.users : []);
        setAllUsersErr(res.error ?? null);
      } catch (e) {
        if (cancelled) return;
        const msg = e instanceof Error ? e.message : "تعذر تحميل المستخدمين";
        setAllUsersErr(msg);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [allUsers.length, fetchAllUsers, tab]);


  // refresh "منذ X" labels كل ثانية
  useEffect(() => {
    const t = window.setInterval(() => setTick((x) => x + 1), 1000);
    return () => window.clearInterval(t);
  }, []);

  useEffect(() => {
    let cancelled = false;
    let ch: ReturnType<typeof supabase.channel> | null = null;

    (async () => {
      if (cancelled) return;
      // Opaque peer key only — do NOT broadcast email/userId/IP/UA on the
      // public Realtime channel; anyone with the publishable key can join it.
      // Identifying admin metadata is fetched via auth-gated server functions
      // (listAdminUsers / listDashboardVisitors / getAdminSessionStats).
      const peerKey = `anon-${Math.random().toString(36).slice(2, 10)}`;

      for (const existing of supabase.getChannels()) {
        if (existing.topic === `realtime:${PRESENCE_CHANNEL}`) {
          try {
            supabase.removeChannel(existing);
          } catch {
            /* noop */
          }
        }
      }

      ch = supabase.channel(PRESENCE_CHANNEL, {
        config: { presence: { key: peerKey } },
      });
      channelRef.current = ch;
      myPeerKeyRef.current = peerKey;

      const recompute = () => {
        if (!ch) return;
        const state = ch.presenceState() as Record<string, Array<Partial<AdminPeer>>>;
        const list: AdminPeer[] = [];
        for (const [k, metas] of Object.entries(state)) {
          const m = metas[0] ?? {};
          list.push({
            key: k,
            email: "",
            userId: null,
            ua: "",
            ip: "",
            at: (m.at as number) ?? Date.now(),
          });
        }
        list.sort((a, b) => a.at - b.at);
        setPeers(list);
      };

      ch.on("presence", { event: "sync" }, recompute)
        .on("presence", { event: "join" }, recompute)
        .on("presence", { event: "leave" }, recompute)
        .on("broadcast", { event: "force_signout" }, async ({ payload }) => {
          const targetKey = (payload as { peerKey?: string } | null)?.peerKey;
          if (targetKey && targetKey !== "*" && targetKey !== myPeerKeyRef.current) return;
          try {
            const { adminLogoutFn } = await import("@/lib/admin-auth.functions");
            await adminLogoutFn().catch(() => undefined);
          } catch {
            /* noop */
          }
          try {
            const { forceAdminRelogin } = await import("@/lib/admin-session");
            forceAdminRelogin("signed_out_remote");
          } catch {
            window.location.replace("/q7v2m9x-portal?reason=signed_out_remote");
          }
        })
        .subscribe(async (status) => {
          if (status === "SUBSCRIBED" && ch) {
            // Only a timestamp — no PII broadcast to untrusted subscribers.
            await ch.track({ at: Date.now() });
          }
        });
    })();

    return () => {
      cancelled = true;
      if (ch) {
        try {
          void ch.untrack();
        } catch {
          /* noop */
        }
        supabase.removeChannel(ch);
      }
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const res = await fetchStats();
        if (!cancelled) setTotalSessions(res.totalSessions);
      } catch {
        if (!cancelled) setTotalSessions(null);
      }
    };
    load();
    const t = window.setInterval(load, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(t);
    };
  }, [fetchStats]);

  const onlineNow = peers.length;
  const onlineDevices = visitors.length || peers.length;
  const uniqueAdmins = Array.from(new Set(peers.map((p) => p.email)));

  const [selected, setSelected] = useState<AdminPeer | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<"all" | "iOS" | "Android" | "macOS" | "Windows" | "Linux">(
    "all",
  );

  const filteredPeers = peers.filter((p) => {
    const dev = parseDevice(p.ua);
    if (filter !== "all" && dev.os !== filter) return false;
    const q = query.trim().toLowerCase();
    if (!q) return true;
    return (
      p.email.toLowerCase().includes(q) ||
      p.ip.toLowerCase().includes(q) ||
      p.ua.toLowerCase().includes(q) ||
      dev.browser.toLowerCase().includes(q) ||
      dev.os.toLowerCase().includes(q) ||
      (p.userId ?? "").toLowerCase().includes(q)
    );
  });

  const filterChips: Array<{ key: typeof filter; label: string }> = [
    { key: "all", label: "الكل" },
    { key: "iOS", label: "iOS" },
    { key: "Android", label: "Android" },
    { key: "macOS", label: "Mac" },
    { key: "Windows", label: "Windows" },
    { key: "Linux", label: "Linux" },
  ];

  const signOutPeer = async (p: AdminPeer) => {
    const isMe = p.key === myPeerKeyRef.current;
    const ok = window.confirm(
      isMe
        ? "تأكيد إنهاء جلستك الحالية؟"
        : `تأكيد إنهاء جلسة ${p.email} (${parseDevice(p.ua).browser} · ${p.ip})؟`,
    );
    if (!ok) return;
    setSigningOut(p.key);
    try {
      const ch = channelRef.current;
      if (!ch) {
        toast.error("القناة غير جاهزة");
        return;
      }
      await ch.send({
        type: "broadcast",
        event: "force_signout",
        payload: { peerKey: p.key, by: "admin" },
      });
      toast.success(isMe ? "جارٍ تسجيل خروجك..." : "تم إرسال إنهاء الجلسة • سيتم تحديث جهازه فوراً");
      if (isMe) {
        // Broadcast لا يعود للمرسل — نفّذ محلياً.
        const { adminLogoutFn } = await import("@/lib/admin-auth.functions");
        await adminLogoutFn().catch(() => undefined);
        const { forceAdminRelogin } = await import("@/lib/admin-session");
        forceAdminRelogin("signed_out_self");
        return;
      }
    } catch (e) {
      toast.error("تعذر إنهاء الجلسة");
      console.error(e);
    } finally {
      // اترك الحالة قليلاً قبل التصفير
      window.setTimeout(() => setSigningOut(null), 1500);
    }
  };

  const signOutAll = async () => {
    if (!window.confirm("إنهاء جلسات جميع الأجهزة النشطة الآن؟ سيتم تحديثها فوراً.")) return;
    setSigningOut("*");
    try {
      const ch = channelRef.current;
      if (!ch) {
        toast.error("القناة غير جاهزة");
        return;
      }
      await ch.send({
        type: "broadcast",
        event: "force_signout",
        payload: { peerKey: "*", by: "admin" },
      });
      toast.success("تم إرسال إنهاء الجلسات لكل الأجهزة");
      const { adminLogoutFn } = await import("@/lib/admin-auth.functions");
      await adminLogoutFn().catch(() => undefined);
      const { forceAdminRelogin } = await import("@/lib/admin-session");
      forceAdminRelogin("signed_out_all");
    } catch (e) {
      toast.error("تعذر إنهاء الجلسات");
      console.error(e);
    } finally {
      window.setTimeout(() => setSigningOut(null), 1500);
    }
  };

  const copy = async (label: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(label);
      toast.success(`تم نسخ ${label}`);
      window.setTimeout(() => setCopiedField(null), 1200);
    } catch {
      toast.error("تعذر النسخ");
    }
  };

  const dev = selected ? parseDevice(selected.ua) : { os: "—", browser: "—" };

  return (
    <>
      <Popover>
        <PopoverTrigger asChild>
          <button
            type="button"
            className="inline-flex items-center gap-3 h-8 px-3 rounded-lg text-fs-xs font-medium hover:opacity-90 transition"
            style={{
              background: "rgba(34,197,94,0.08)",
              border: "1px solid rgba(34,197,94,0.25)",
              color: "var(--admin-success-text)",
            }}
            title="الأجهزة النشطة الآن / إجمالي الأجهزة المسجلة"
          >
            <span className="inline-flex items-center gap-1.5">
              <span className="relative flex h-2 w-2">
                {onlineDevices > 0 && (
                  <span className="absolute inline-flex h-full w-full rounded-full bg-green-400 opacity-75 animate-ping" />
                )}
                <span
                  className="relative inline-flex h-2 w-2 rounded-full"
                  style={{ background: onlineDevices > 0 ? "var(--admin-success-text)" : "var(--admin-text-muted)" }}
                />
              </span>
              <Monitor className="h-3 w-3" />
              <span className="tabular-nums">{onlineDevices}</span>
              <span className="opacity-70">جهاز</span>
              {uniqueAdmins.length > 0 && (
                <span className="opacity-70">· {uniqueAdmins.length} أدمن</span>
              )}
            </span>
            <span className="opacity-30">|</span>
            <span className="inline-flex items-center gap-1.5" style={{ color: "var(--admin-text-secondary)" }}>
              <Users className="h-3 w-3" />
              <span className="tabular-nums">{totalSessions ?? "…"}</span>
              <span className="opacity-70">جلسة</span>
            </span>
            <ChevronDown className="h-3 w-3 opacity-60" />
          </button>
        </PopoverTrigger>
        <PopoverContent
          align="end"
          dir="rtl"
          className="w-80 p-0"
          style={{
            background: "var(--admin-bg-header)",
            border: "1px solid var(--admin-bg-input)",
            color: "var(--admin-text-primary)",
          }}
        >
          <div className="px-3 py-2 border-b" style={{ borderColor: "var(--admin-border)" }}>
            <div
              className="flex items-center gap-1 p-0.5 rounded-md"
              style={{
                background: "var(--admin-bg-input)",
                border: "1px solid var(--admin-border)",
              }}
            >
              {[
                { k: "online" as const, label: `أدمن متصل (${onlineNow})` },
                { k: "devices" as const, label: `كل الأجهزة (${visitors.length})` },
                { k: "all" as const, label: `الأدمن (${allUsers.length})` },
              ].map((t) => {
                const active = tab === t.k;
                return (
                  <button
                    key={t.k}
                    type="button"
                    onClick={() => setTab(t.k)}
                    className="flex-1 h-7 rounded text-fs-xs font-medium transition px-1"
                    style={{
                      background: active ? "rgba(79,142,247,0.18)" : "transparent",
                      color: active ? "var(--admin-info-text)" : "var(--admin-text-muted)",
                      border: active ? "1px solid rgba(79,142,247,0.35)" : "1px solid transparent",
                    }}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
            <div className="text-fs-xs mt-2" style={{ color: "var(--admin-text-muted)" }}>
              {tab === "online"
                ? `${onlineNow} جهاز · ${uniqueAdmins.length} حساب · اضغط للتفاصيل`
                : tab === "devices"
                  ? `${visitors.length} زائر نشط على الداش بورد (آخر دقيقتين)`
                  : `${allUsers.length} حساب أدمن مسجّل`}
            </div>

            <div className="relative mt-2">
              <Search
                className="absolute right-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5"
                style={{ color: "var(--admin-text-muted)" }}
              />
              <input
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="ابحث بالإيميل، IP، أو نوع الجهاز…"
                className="w-full h-8 pr-7 pl-7 rounded-md text-fs-xs outline-none focus:ring-1"
                style={{
                  background: "var(--admin-bg-input)",
                  border: "1px solid var(--admin-bg-input)",
                  color: "var(--admin-text-primary)",
                }}
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery("")}
                  className="absolute left-1.5 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                  title="مسح"
                >
                  <X className="h-3 w-3" style={{ color: "var(--admin-text-muted)" }} />
                </button>
              )}
            </div>

            {(tab === "online" || tab === "devices") && onlineNow > 0 && (
              <button
                type="button"
                onClick={() => void signOutAll()}
                disabled={signingOut === "*"}
                className="mt-2 w-full inline-flex items-center justify-center gap-1.5 h-8 px-3 rounded-md text-fs-xs font-medium transition disabled:opacity-50"
                style={{
                  background: "rgba(239,68,68,0.10)",
                  border: "1px solid rgba(239,68,68,0.35)",
                  color: "var(--admin-danger-text, #ef4444)",
                }}
                title="بثّ إشعار إنهاء لكل الأجهزة النشطة — تُطرد وتُحدَّث فوراً"
              >
                <LogOut className="h-3 w-3" />
                {signingOut === "*" ? "جارٍ الإرسال..." : `تسجيل خروج الكل (${onlineNow}) وتحديث`}
              </button>
            )}

            {(tab === "online" || tab === "devices") && (
              <div className="flex flex-wrap gap-1 mt-2">
                {filterChips.map((c) => {
                  const active = filter === c.key;
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => setFilter(c.key)}
                      className="px-2 h-6 rounded-full text-fs-xs transition"
                      style={{
                        background: active ? "rgba(79,142,247,0.18)" : "var(--admin-bg-input)",
                        border: `1px solid ${active ? "rgba(79,142,247,0.45)" : "var(--admin-border)"}`,
                        color: active ? "#bfdbfe" : "var(--admin-text-muted)",
                      }}
                    >
                      {c.label}
                    </button>
                  );
                })}
              </div>
            )}
          </div>
          <div className="max-h-72 overflow-y-auto">
            {tab === "online" ? (
              filteredPeers.length === 0 ? (
                <div className="px-3 py-6 text-center text-fs-sm" style={{ color: "var(--admin-text-muted)" }}>
                  {peers.length === 0 ? "لا يوجد أدمن متصل حالياً" : "لا نتائج مطابقة"}
                </div>
              ) : (
                filteredPeers.map((p) => {
                  const isMe = p.key === myPeerKeyRef.current;
                  const busy = signingOut === p.key;
                  return (
                    <div
                      key={p.key}
                      role="button"
                      tabIndex={0}
                      onClick={() => setSelected(p)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === " ") setSelected(p);
                      }}
                      className="w-full text-right px-3 py-2 flex items-center justify-between gap-2 border-b last:border-b-0 hover:bg-black/5 dark:hover:bg-white/5 transition cursor-pointer"
                      style={{ borderColor: "var(--admin-bg-input)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className="text-fs-sm font-medium truncate flex items-center gap-1.5"
                          style={{ color: "var(--admin-text-primary)" }}
                        >
                          {p.email}
                          {isMe && (
                            <span
                              className="text-fs-2xs px-1.5 py-0.5 rounded"
                              style={{
                                background: "rgba(79,142,247,0.18)",
                                color: "var(--admin-info-text)",
                                border: "1px solid rgba(79,142,247,0.35)",
                              }}
                            >
                              أنت
                            </span>
                          )}
                        </div>
                        <div
                          className="text-fs-xs mt-0.5 flex items-center gap-1.5 flex-wrap"
                          style={{ color: "var(--admin-text-muted)" }}
                        >
                          <span>
                            {parseDevice(p.ua).browser} · {parseDevice(p.ua).os}
                          </span>
                          <span className="opacity-50">•</span>
                          <span className="font-mono tabular-nums">{p.ip}</span>
                          <span className="opacity-50">•</span>
                          <span>{timeAgo(p.at)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            background: "#22c55e",
                            boxShadow: "0 0 8px rgba(34,197,94,0.6)",
                          }}
                        />
                        <button
                          type="button"
                          disabled={busy}
                          onClick={(e) => {
                            e.stopPropagation();
                            void signOutPeer(p);
                          }}
                          className="inline-flex items-center gap-1 h-7 px-2 rounded text-fs-xs transition disabled:opacity-50"
                          style={{
                            background: "rgba(239,68,68,0.10)",
                            border: "1px solid rgba(239,68,68,0.30)",
                            color: "var(--admin-danger-text)",
                          }}
                          title={isMe ? "إنهاء جلستك الحالية" : "إنهاء جلسة هذا الأدمن"}
                        >
                          <LogOut className="h-3 w-3" />
                          <span>{busy ? "..." : "خروج"}</span>
                        </button>
                      </div>
                    </div>
                  );
                })
              )
            ) : tab === "devices" ? (
              // ====== كل الأجهزة على الداش بورد ======
              (() => {
                const q = query.trim().toLowerCase();
                const list = visitors.filter((v) => {
                  if (filter !== "all") {
                    const d = parseDevice(v.ua ?? "");
                    if (d.os !== filter) return false;
                  }
                  if (!q) return true;
                  const d = parseDevice(v.ua ?? "");
                  return (
                    (v.ip ?? "").toLowerCase().includes(q) ||
                    (v.ua ?? "").toLowerCase().includes(q) ||
                    (v.currentPage ?? "").toLowerCase().includes(q) ||
                    (v.country ?? "").toLowerCase().includes(q) ||
                    (v.city ?? "").toLowerCase().includes(q) ||
                    v.sessionId.toLowerCase().includes(q) ||
                    d.browser.toLowerCase().includes(q) ||
                    d.os.toLowerCase().includes(q)
                  );
                });
                if (visitorsErr) {
                  return (
                    <div className="px-3 py-6 text-center text-fs-sm" style={{ color: "var(--admin-danger-text)" }}>
                      تعذر جلب الأجهزة: {visitorsErr}
                    </div>
                  );
                }
                if (list.length === 0) {
                  return (
                    <div className="px-3 py-6 text-center text-fs-sm" style={{ color: "var(--admin-text-muted)" }}>
                      {visitors.length === 0 ? "لا يوجد أجهزة على الداش بورد" : "لا نتائج مطابقة"}
                    </div>
                  );
                }
                return list.map((v) => {
                  const d = parseDevice(v.ua ?? "");
                  const ts = Date.parse(v.lastSeen);
                  const place = [v.city, v.country].filter(Boolean).join(", ");
                  return (
                    <div
                      key={v.sessionId}
                      className="w-full text-right px-3 py-2 flex items-center justify-between gap-2 border-b last:border-b-0"
                      style={{ borderColor: "var(--admin-bg-input)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className="text-fs-sm font-medium truncate flex items-center gap-1.5"
                          style={{ color: "var(--admin-text-primary)" }}
                        >
                          <span className="truncate">{v.currentPage ?? "—"}</span>
                          {v.registered && (
                            <span
                              className="text-fs-2xs px-1.5 py-0.5 rounded shrink-0"
                              style={{
                                background: "rgba(34,197,94,0.12)",
                                color: "var(--admin-success-text)",
                                border: "1px solid rgba(34,197,94,0.30)",
                              }}
                            >
                              مسجّل
                            </span>
                          )}
                        </div>
                        <div
                          className="text-fs-xs mt-0.5 flex items-center gap-1.5 flex-wrap"
                          style={{ color: "var(--admin-text-muted)" }}
                        >
                          <span>
                            {d.browser} · {d.os}
                          </span>
                          <span className="opacity-50">•</span>
                          <span className="font-mono tabular-nums">{v.ip ?? "—"}</span>
                          {place && (
                            <>
                              <span className="opacity-50">•</span>
                              <span>{place}</span>
                            </>
                          )}
                          <span className="opacity-50">•</span>
                          <span>{ts ? timeAgo(ts) : "—"}</span>
                        </div>
                      </div>
                      <span
                        className="h-2 w-2 rounded-full shrink-0"
                        style={{ background: "var(--admin-success-text)", boxShadow: "0 0 8px rgba(34,197,94,0.6)" }}
                      />
                    </div>
                  );
                });
              })()
            ) : (
              // ====== كل الأدمن المسجّلين ======
              (() => {
                const onlineIds = new Set(peers.map((p) => p.userId).filter(Boolean) as string[]);
                const q = query.trim().toLowerCase();
                const list = allUsers.filter((u) => {
                  if (!q) return true;
                  return u.email.toLowerCase().includes(q) || u.id.toLowerCase().includes(q);
                });
                if (allUsersErr) {
                  return (
                    <div className="px-3 py-6 text-center text-fs-sm" style={{ color: "var(--admin-danger-text)" }}>
                      تعذر جلب القائمة: {allUsersErr}
                    </div>
                  );
                }
                if (list.length === 0) {
                  return (
                    <div className="px-3 py-6 text-center text-fs-sm" style={{ color: "var(--admin-text-muted)" }}>
                      {allUsers.length === 0 ? "لا يوجد حسابات أدمن" : "لا نتائج مطابقة"}
                    </div>
                  );
                }
                return list.map((u) => {
                  const isOnline = onlineIds.has(u.id);
                  const last = u.lastSignInAt ? new Date(u.lastSignInAt) : null;
                  return (
                    <div
                      key={u.id}
                      className="w-full text-right px-3 py-2 flex items-center justify-between gap-2 border-b last:border-b-0"
                      style={{ borderColor: "var(--admin-bg-input)" }}
                    >
                      <div className="min-w-0 flex-1">
                        <div
                          className="text-fs-sm font-medium truncate"
                          style={{ color: "var(--admin-text-primary)" }}
                        >
                          {u.email}
                        </div>
                        <div
                          className="text-fs-xs mt-0.5 flex items-center gap-1.5 flex-wrap"
                          style={{ color: "var(--admin-text-muted)" }}
                        >
                          <span>آخر دخول: {last ? timeAgo(last.getTime()) : "—"}</span>
                          <span className="opacity-50">•</span>
                          <span className="font-mono text-fs-2xs" title={u.id}>
                            {u.id.slice(0, 8)}…
                          </span>
                        </div>
                      </div>
                      <span
                        className="text-fs-xs px-2 py-0.5 rounded shrink-0"
                        style={{
                          background: isOnline ? "rgba(34,197,94,0.12)" : "rgba(100,116,139,0.12)",
                          color: isOnline ? "var(--admin-success-text)" : "var(--admin-text-muted)",
                          border: `1px solid ${isOnline ? "rgba(34,197,94,0.30)" : "rgba(100,116,139,0.25)"}`,
                        }}
                      >
                        {isOnline ? "متصل" : "غير متصل"}
                      </span>
                    </div>
                  );
                });
              })()
            )}
          </div>
        </PopoverContent>
      </Popover>

      <Dialog open={!!selected} onOpenChange={(o) => !o && setSelected(null)}>
        <DialogContent
          dir="rtl"
          className="max-w-lg"
          style={{
            background: "var(--admin-bg-header)",
            border: "1px solid var(--admin-bg-input)",
            color: "var(--admin-text-primary)",
          }}
        >
          <DialogHeader>
            <DialogTitle style={{ color: "var(--admin-text-primary)" }}>تفاصيل الجلسة</DialogTitle>
            <DialogDescription style={{ color: "var(--admin-text-muted)" }}>{selected?.email}</DialogDescription>
          </DialogHeader>

          {selected && (
            <div className="space-y-3 text-fs-sm">
              <DetailRow
                label="User ID"
                value={selected.userId ?? "—"}
                onCopy={() => copy("User ID", selected.userId ?? "")}
                copied={copiedField === "User ID"}
                mono
              />
              <DetailRow
                label="الإيميل"
                value={selected.email}
                onCopy={() => copy("الإيميل", selected.email)}
                copied={copiedField === "الإيميل"}
              />
              <DetailRow
                label="عنوان IP"
                value={selected.ip}
                onCopy={() => copy("IP", selected.ip)}
                copied={copiedField === "IP"}
                mono
              />
              <DetailRow label="المتصفح / النظام" value={`${dev.browser} · ${dev.os}`} />
              <DetailRow
                label="معرّف الجلسة (Presence)"
                value={selected.key}
                onCopy={() => copy("Presence Key", selected.key)}
                copied={copiedField === "Presence Key"}
                mono
              />
              <DetailRow
                label="الاتصال"
                value={`${new Date(selected.at).toLocaleString("ar")} (${timeAgo(selected.at)})`}
              />
              <div>
                <div className="mb-1 text-fs-xs" style={{ color: "var(--admin-text-muted)" }}>
                  User Agent الكامل
                </div>
                <div
                  className="relative p-2 rounded font-mono text-fs-xs break-all leading-relaxed"
                  style={{
                    background: "var(--admin-bg-input)",
                    border: "1px solid var(--admin-border)",
                    color: "var(--admin-text-secondary)",
                  }}
                >
                  <button
                    type="button"
                    onClick={() => copy("UA", selected.ua)}
                    className="absolute top-1.5 left-1.5 p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                    title="نسخ"
                  >
                    {copiedField === "UA" ? (
                      <Check className="h-3 w-3 text-green-400" />
                    ) : (
                      <Copy className="h-3 w-3 text-slate-400" />
                    )}
                  </button>
                  {selected.ua || "—"}
                </div>
              </div>
            </div>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function DetailRow({
  label,
  value,
  onCopy,
  copied,
  mono,
}: {
  label: string;
  value: string;
  onCopy?: () => void;
  copied?: boolean;
  mono?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-fs-xs shrink-0" style={{ color: "var(--admin-text-muted)" }}>
        {label}
      </span>
      <div className="flex items-center gap-1.5 min-w-0">
        <span
          className={`truncate ${mono ? "font-mono" : ""}`}
          style={{ color: "var(--admin-text-primary)" }}
          title={value}
        >
          {value}
        </span>
        {onCopy && (
          <button
            type="button"
            onClick={onCopy}
            className="p-1 rounded hover:bg-black/10 dark:hover:bg-white/10 shrink-0"
            title="نسخ"
          >
            {copied ? (
              <Check className="h-3 w-3" style={{ color: "var(--admin-success-text)" }} />
            ) : (
              <Copy className="h-3 w-3" style={{ color: "var(--admin-text-muted)" }} />
            )}
          </button>
        )}
      </div>
    </div>
  );
}
