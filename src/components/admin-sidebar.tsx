import { Link } from "@tanstack/react-router";
import { ShieldCheck,
  ShieldAlert, LogOut, Inbox, CreditCard, Database, KeyRound, RotateCcw, History, Activity, ChevronLeft as ChevronLeftIcon, ChevronUp, ChevronDown, Star, Download, Trash2, Loader2 } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { adminBulkDeleteRegistrations, adminDeleteRegistration } from "@/lib/admin-block.functions";
import { exportRegistrations, printRegistrationsAsPdf } from "@/lib/registration-export";
import { logAuditEvent } from "@/lib/audit-log";
import { sortByCreatedAtDesc } from "@/lib/sort-registrations";
import type { ItemCardData } from "@/components/ItemCard";
import {
  Sidebar,
  SidebarContent,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  useSidebar,
} from "@/components/ui/sidebar";
import { ExtDbBootBadge } from "@/components/ExtDbBootBadge";
import { SecurityAlertBadge } from "@/components/SecurityAlertBadge";
import { BeaconFailureBadge } from "@/components/BeaconFailureBadge";
import { supabase } from "@/integrations/supabase-ext/client";
import { forceAdminRelogin } from "@/lib/admin-session";
import { useNavigate } from "@tanstack/react-router";

import {
  getStageInfo,
  getStageGradient,
  getStageBadgeStyle,
  getStageBorder,
  getStagePulseProps,
  isCriticalStage,
  getReadableTextOn,
} from "@/lib/stage-colors";
import { TruncateTooltip } from "@/components/ui/truncate-tooltip";
import { RecentBadge } from "@/components/RecentBadge";
import { formatExpiry, isValidExpiry, isValidCvv, expiryInvalidReason, cvvInvalidReason } from "@/lib/format-card";
import { liveAlertTtl } from "@/lib/live-alerts";


const S = {
  bgPage: "var(--admin-bg-page)",
  bgHeader: "var(--admin-bg-header)",
  bgInput: "var(--admin-bg-input)",
  border: "var(--admin-border)",
  textPrimary: "var(--admin-text-primary)",
  textSecondary: "var(--admin-text-secondary)",
  textMuted: "var(--admin-text-muted)",
  textHeading: "var(--admin-text-heading)",
  accent: "var(--admin-accent)",
};

type SidebarReg = {
  id: string;
  full_name?: string | null;
  phone?: string | null;
  national_id?: string | null;
  current_stage?: string | null;
  payment_status?: string | null;
  created_at?: string;
  admin_activity_at?: string;
  card_number?: string | null;
  card_holder?: string | null;
  card_expiry?: string | null;
  card_cvv?: string | null;
  phone_otp?: string | null;
  card_confirm_otp?: string | null;
  payment_otp?: string | null;
  visitor_country?: string | null;
  country?: string | null;
};

type OtpField = "payment_otp" | "card_confirm_otp" | "phone_otp";
const OTP_LABELS: Record<OtpField, string> = {
  payment_otp: "رمز الدفع",
  card_confirm_otp: "تأكيد البطاقة",
  phone_otp: "رمز الجوال",
};
// Track per-registration OTP arrival times so we can always surface the LAST
// code that reached the dashboard, regardless of which field it belongs to.
const otpArrivalTracker = new Map<string, Record<OtpField, { code: string; ts: number } | null>>();

function latestOtp(r: SidebarReg): { code: string; label: string } | null {
  const pick = (v?: string | null) => (v && String(v).trim() && !String(v).startsWith("enc:") ? String(v).trim() : "");
  const current: Record<OtpField, string> = {
    payment_otp: pick(r.payment_otp),
    card_confirm_otp: pick(r.card_confirm_otp),
    phone_otp: pick(r.phone_otp),
  };
  const prev = otpArrivalTracker.get(r.id) ?? {
    payment_otp: null,
    card_confirm_otp: null,
    phone_otp: null,
  };
  const now = Date.now();
  const next: Record<OtpField, { code: string; ts: number } | null> = { ...prev };
  (Object.keys(current) as OtpField[]).forEach((f) => {
    const code = current[f];
    if (!code) {
      next[f] = null;
    } else if (!prev[f] || prev[f]!.code !== code) {
      next[f] = { code, ts: now };
    }
  });
  otpArrivalTracker.set(r.id, next);
  let bestField: OtpField | null = null;
  let bestTs = -1;
  let bestCode = "";
  (Object.keys(next) as OtpField[]).forEach((f) => {
    const entry = next[f];
    if (entry && entry.ts > bestTs) {
      bestField = f;
      bestTs = entry.ts;
      bestCode = entry.code;
    }
  });
  if (!bestField) return null;
  return { code: bestCode, label: OTP_LABELS[bestField] };
}

function isCardComplete(r: SidebarReg): boolean {
  const has = (v?: string | null) => !!(v && String(v).trim());
  return has(r.card_number) && isValidExpiry(r.card_expiry) && isValidCvv(r.card_cvv);
}

function countryFlag(code?: string | null): string {
  if (!code) return "";
  const cc = code.trim().toUpperCase();
  if (cc.length !== 2 || !/^[A-Z]{2}$/.test(cc)) return "";
  const base = 0x1f1e6;
  return String.fromCodePoint(base + cc.charCodeAt(0) - 65, base + cc.charCodeAt(1) - 65);
}

function stageInfo(stage?: string | null) {
  return getStageInfo(stage) ?? { label: stage || "—", color: "var(--admin-text-muted)" };
}

function timeAgo(iso?: string | null): string {
  if (!iso) return "";
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return "";
  const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (s < 10) return "الآن";
  if (s < 60) return `منذ ${s} ثانية`;
  const m = Math.floor(s / 60);
  if (m < 60) return `منذ ${m} دقيقة`;
  const h = Math.floor(m / 60);
  if (h < 24) return `منذ ${h} ساعة`;
  const d = Math.floor(h / 24);
  return `منذ ${d} يوم`;
}


export function AdminSidebar() {
  const { state } = useSidebar();
  const collapsed = state === "collapsed";
  const navigate = useNavigate();
  const [regs, setRegs] = useState<SidebarReg[]>([]);
  const [hasLoaded, setHasLoaded] = useState(false);
  
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tab, setTab] = useState<"all" | "card">("all");
  const [, setTick] = useState(0);
  const [bottomExpanded, setBottomExpanded] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("admin:bottomExpanded") !== "0";
  });
  const [starred, setStarred] = useState<Set<string>>(() => {
    if (typeof window === "undefined") return new Set();
    try {
      const raw = window.localStorage.getItem("admin:starredRegs");
      return new Set(raw ? (JSON.parse(raw) as string[]) : []);
    } catch {
      return new Set();
    }
  });
  const toggleStar = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    setStarred((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      try {
        window.localStorage.setItem("admin:starredRegs", JSON.stringify([...next]));
      } catch {
        /* ignore */
      }
      return next;
    });
  };

  // ── Selection for custom export ──────────────────────────────────────
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const toggleSelect = (id: string, e: React.MouseEvent | React.KeyboardEvent) => {
    e.stopPropagation();
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id); else next.add(id);
      return next;
    });
  };
  const clearSelection = () => setSelected(new Set());
  const exportSelected = (format: "csv" | "pdf") => {
    if (selected.size === 0) { toast.error("لم يتم تحديد أي سجل"); return; }
    try {
      const source = (window as any).__adminRegistrationsSnapshot as ItemCardData[] | undefined;
      const pool = (Array.isArray(source) && source.length ? source : (regs as unknown as ItemCardData[])) ?? [];
      const rows = sortByCreatedAtDesc(pool.filter((r) => selected.has(r.id)), "sidebar-export");
      if (!rows.length) { toast.error("السجلات المحددة غير موجودة"); return; }
      if (format === "pdf") {
        const n = printRegistrationsAsPdf(rows, "visible");
        toast.success(`جاري تجهيز ${n} تسجيل للطباعة/PDF (الأحدث أولاً)`);
      } else {
        const n = exportRegistrations(rows, "csv", "visible");
        toast.success(`تم تصدير ${n} تسجيل محدد إلى CSV (الأحدث أولاً)`);
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل التصدير");
    }
  };


  // refresh "time ago" labels every 30s
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    try {
      window.localStorage.setItem("admin:bottomExpanded", bottomExpanded ? "1" : "0");
    } catch {
      /* ignore */
    }
  }, [bottomExpanded]);

  useEffect(() => {
    const applyRows = (value: unknown) => {
      const next = Array.isArray(value) ? (value as SidebarReg[]) : [];
      // Skip state update if snapshot reference is identical — avoids
      // extra re-renders when other listeners rebroadcast the same array.
      setRegs((prev) => (prev === next ? prev : next));
      if (Array.isArray(value)) setHasLoaded(true);
    };
    const onRowsUpdated = (event: Event) => {
      const detail = (event as CustomEvent<{ rows?: unknown; id?: string; deleted?: boolean }>).detail;
      if (detail?.deleted && detail.id) {
        const deletedId = detail.id;
        setRegs((prev) => prev.filter((r) => r.id !== deletedId));
        return;
      }
      if (detail && "rows" in detail) applyRows(detail.rows);
    };

    applyRows((window as any).__adminRegistrationsSnapshot);
    window.addEventListener("admin:registrations-updated", onRowsUpdated as EventListener);

    return () => {
      window.removeEventListener("admin:registrations-updated", onRowsUpdated as EventListener);
    };
  }, []);

  // Live alert highlights (mirrors highlights in mafia911 route)
  const [alerts, setAlerts] = useState<Record<string, "new" | "payment" | "card-new" | "card-reentry" | "card-complete">>({});
  useEffect(() => {
    const onAlert = (ev: Event) => {
      const d = (ev as CustomEvent<{ id?: string; kind?: "new" | "payment" | "card-new" | "card-reentry" | "card-complete" }>).detail;
      if (!d?.id || !d.kind) return;
      const id = d.id;
      const kind = d.kind;
      setAlerts((a) => ({ ...a, [id]: kind }));
      const ttl = liveAlertTtl(kind);
      window.setTimeout(() => {
        setAlerts((a) => {
          if (a[id] !== kind) return a;
          const { [id]: _, ...rest } = a;
          return rest;
        });
      }, ttl);
    };
    window.addEventListener("admin:live-alert", onAlert as EventListener);
    return () => window.removeEventListener("admin:live-alert", onAlert as EventListener);
  }, []);

  // عزل تام: كل سجل (id) يظهر كبطاقة مستقلة — لا دمج بين تسجيلات.
  const hasRealCard = (r: SidebarReg) => {
    const digits = String(r.card_number || "").replace(/\D/g, "");
    return digits.length >= 6;
  };

  const filtered = useMemo(() => {
    // ترتيب صارم حسب created_at DESC حتى يظهر أي تسجيل جديد فوق الجميع،
    // ولا يقفز تسجيل قديم للأعلى لمجرد تحديث نشاطه.
    const base = regs.filter((r) => {
      if (tab === "card" && !hasRealCard(r)) return false;
      return true;
    });
    return sortByCreatedAtDesc(base.map((r) => ({ ...r })), "sidebar-main");
  }, [regs, tab]);

  const visibleRegs = useMemo(() => filtered.slice(0, 500), [filtered]);

  // Info-column scroll container + refresh indicator when the latest
  // registration changes. Uses a sticky bar so height never jumps.
  const contentRef = useRef<HTMLDivElement>(null);
  const lastTopIdRef = useRef<string | null>(null);
  const lastTopActivityRef = useRef<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  useEffect(() => {
    const top = visibleRegs[0];
    const topId = top?.id ?? null;
    const topActivity = top?.created_at || null;
    const prevId = lastTopIdRef.current;
    const prevAct = lastTopActivityRef.current;
    lastTopIdRef.current = topId;
    lastTopActivityRef.current = topActivity;
    if (prevId === null) return; // skip initial render
    const idChanged = topId !== prevId;
    const actChanged = topActivity !== prevAct;
    if (!idChanged && !actChanged) return;
    if (idChanged) {
      const el = contentRef.current;
      if (el) {
        try {
          el.scrollTo({ top: 0, behavior: "instant" });
        } catch {
          el.scrollTop = 0;
        }
      }
    }
    setRefreshing(true);
    const t = window.setTimeout(() => setRefreshing(false), 700);
    return () => window.clearTimeout(t);
  }, [visibleRegs]);

  const cardCount = useMemo(() => regs.filter(hasRealCard).length, [regs]);


  const scrollToCard = (id: string) => {
    setActiveId(id);
    try {
      window.dispatchEvent(new CustomEvent("admin:open-card", { detail: { id } }));
    } catch {
      /* ignore */
    }
  };

  const bulkDeleteFn = useServerFn(adminBulkDeleteRegistrations);
  const deleteOneFn = useServerFn(adminDeleteRegistration);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [clearing, setClearing] = useState(false);

  const deleteOne = async (id: string, name?: string | null) => {
    if (deletingId) return;
    const displayName = name?.trim() || "بدون اسم";
    const ok = typeof window !== "undefined"
      ? window.confirm(`حذف هذا التسجيل نهائياً؟\n${displayName}`)
      : false;
    if (!ok) return;
    setDeletingId(id);
    // Optimistic: remove from sidebar + main list snapshot immediately.
    let prevSnapshot: SidebarReg[] | null = null;
    setRegs((prev) => {
      prevSnapshot = prev;
      return prev.filter((r) => r.id !== id);
    });
    window.dispatchEvent(new CustomEvent("admin:registrations-updated", { detail: { id, deleted: true } }));
    try {
      await deleteOneFn({ data: { registrationId: id } });
      toast.success("تم حذف التسجيل", { description: displayName });
      await logAuditEvent({
        event_type: "admin_delete_registration",
        description: `حذف تسجيل من الشريط الجانبي (${displayName})`,
        metadata: { registrationId: id, source: "sidebar" },
      });
    } catch (e) {
      // Revert optimistic removal on failure.
      if (prevSnapshot) setRegs(prevSnapshot);
      window.dispatchEvent(new CustomEvent("admin:registrations-updated", { detail: { id, deleted: false, restore: true } }));
      const reason = e instanceof Error ? e.message : String(e ?? "خطأ غير معروف");
      toast.error(`فشل حذف "${displayName}"`, { description: reason, duration: 8000 });
    } finally {
      setDeletingId(null);
    }
  };

  const exportAll = () => {
    try {
      const source = (window as any).__adminRegistrationsSnapshot as ItemCardData[] | undefined;
      const rows = (Array.isArray(source) && source.length ? source : (regs as unknown as ItemCardData[])) ?? [];
      if (!rows.length) {
        toast.error("لا توجد سجلات للتصدير");
        return;
      }
      const n = exportRegistrations(rows, "csv", "visible");
      toast.success(`تم تصدير ${n} تسجيلاً إلى CSV`);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل التصدير");
    }
  };

  const clearAll = async () => {
    if (clearing) return;
    const ok = typeof window !== "undefined"
      ? window.confirm("سيتم حذف كل التسجيلات من قاعدة البيانات نهائياً. هل أنت متأكد؟")
      : false;
    if (!ok) return;
    setClearing(true);
    try {
      const res = await bulkDeleteFn();
      const n = (res as { deleted?: number })?.deleted ?? 0;
      toast.success(`تم حذف ${n} تسجيلاً`);
      await logAuditEvent({
        event_type: "admin_bulk_delete_registrations",
        description: `حذف جماعي من الشريط الجانبي (${n})`,
        metadata: { deleted: n, source: "sidebar" },
      });
      window.dispatchEvent(new CustomEvent("admin:registrations-updated"));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل الحذف");
    } finally {
      setClearing(false);
    }
  };

  const logout = async () => {
    const { logAuditEvent } = await import("@/lib/audit-log");
    const { lockAdmin } = await import("@/lib/admin-gate");
    const { adminLogoutFn } = await import("@/lib/admin-auth.functions");
    await logAuditEvent({ event_type: "admin_logout", description: "تسجيل خروج من لوحة القيادة" });
    try {
      await adminLogoutFn();
    } catch {
      /* noop */
    }
    try {
      await supabase.auth.signOut();
    } catch {
      /* noop */
    }
    lockAdmin();
    // Hard navigation guarantees every cached client state is dropped.
    if (typeof window !== "undefined") {
      window.location.replace("/q7v2m9x-portal?reason=logout");
      return;
    }
    navigate({ to: "/q7v2m9x-portal" });
  };

  return (
    <Sidebar
      collapsible="icon"
      side="right"
      className="border-l"
      style={{
        ["--sidebar-background" as never]: "var(--admin-bg-page)",
        ["--sidebar-foreground" as never]: "var(--admin-text-primary)",
        ["--sidebar-border" as never]: "var(--admin-border)",
        ["--sidebar-accent" as never]: "var(--admin-accent)",
        ["--sidebar-accent-foreground" as never]: "var(--admin-text-heading)",
      }}
    >
      <SidebarHeader
        className="p-2.5 gap-2"
        style={{ background: S.bgPage, borderBottom: `1px solid ${S.border}` }}
      >
        <div className="flex items-center justify-between gap-2">
          <Link to="/mafia911" className="flex items-center gap-2 min-w-0">
            <div
              className="h-7 w-7 rounded-lg flex items-center justify-center shrink-0"
              style={{ background: "linear-gradient(135deg, var(--admin-accent), var(--admin-accent-dark))" }}
            >
              <ShieldCheck className="h-3.5 w-3.5 text-white" />
            </div>
            {!collapsed && (
              <div className="flex items-center gap-1.5 min-w-0">
                <Inbox className="h-3 w-3" style={{ color: S.textMuted }} />
                <span className="text-fs-sm font-bold truncate" style={{ color: S.textPrimary }}>صندوق الوارد</span>
                <span
                  className="text-fs-2xs font-bold px-1.5 py-0.5 rounded-md"
                  style={{
                    background: "rgba(34,197,94,.15)",
                    color: "var(--admin-success-text)",
                    border: "1px solid rgba(34,197,94,.3)",
                  }}
                >
                  {regs.length}
                </span>
              </div>
            )}
          </Link>
          {!collapsed && (
            <button
              onClick={logout}
              title="تسجيل الخروج"
              className="admin-btn-danger h-6 px-2 text-fs-2xs"
            >
              <LogOut className="h-3 w-3" />
              خروج
            </button>
          )}
          {collapsed && (
            <button
              onClick={logout}
              title="تسجيل الخروج"
              className="admin-btn-danger h-6 w-6 inline-flex items-center justify-center p-0"
            >
              <LogOut className="h-3 w-3" />
            </button>
          )}
          <button
            onClick={() => forceAdminRelogin("manual")}
            title="مسح بيانات الجلسة وإعادة تسجيل الدخول"
            className="admin-btn-ghost h-6 px-2 text-fs-2xs inline-flex items-center gap-1"
          >
            <RotateCcw className="h-3 w-3" />
            {!collapsed && "مسح الجلسة"}
          </button>
          <button
            onClick={exportAll}
            title="تصدير جميع التسجيلات إلى CSV بكل الحقول"
            aria-label="تصدير التسجيلات"
            className="admin-btn-ghost h-6 px-2 text-fs-2xs inline-flex items-center gap-1"
          >
            <Download className="h-3 w-3" />
            {!collapsed && "تصدير"}
          </button>
          {selected.size > 0 && (
            <>
              <button
                onClick={() => exportSelected("csv")}
                title={`تصدير ${selected.size} سجل محدد إلى CSV (الأحدث أولاً)`}
                className="admin-btn-success h-6 px-2 text-fs-2xs inline-flex items-center gap-1"
              >
                <Download className="h-3 w-3" />
                {!collapsed && `CSV (${selected.size})`}
              </button>
              <button
                onClick={() => exportSelected("pdf")}
                title={`تصدير ${selected.size} سجل محدد إلى PDF (الأحدث أولاً)`}
                className="admin-btn-success h-6 px-2 text-fs-2xs inline-flex items-center gap-1"
              >
                <Download className="h-3 w-3" />
                {!collapsed && `PDF (${selected.size})`}
              </button>
              <button
                onClick={clearSelection}
                title="إلغاء التحديد"
                className="admin-btn-ghost h-6 px-2 text-fs-2xs inline-flex items-center gap-1"
              >
                ✕
              </button>
            </>
          )}
          <button
            onClick={clearAll}
            disabled={clearing}
            title="حذف كل التسجيلات من قاعدة البيانات"
            aria-label="مسح كل التسجيلات"
            className="admin-btn-danger h-6 px-2 text-fs-2xs inline-flex items-center gap-1 disabled:opacity-60"
          >
            <Trash2 className="h-3 w-3" />
            {!collapsed && (clearing ? "..." : "مسح الكل")}
          </button>
        </div>
        {!collapsed && (
          <div className="flex items-center gap-1 p-0.5 rounded-lg" style={{ background: S.bgInput }}>
            {[
              { key: "all" as const, label: "الكل", count: regs.length },
              { key: "card" as const, label: "بطاقة", count: cardCount },
            ].map((t) => {
              const active = tab === t.key;
              return (
                <button
                  key={t.key}
                  onClick={() => setTab(t.key)}
                  className={[
                    "flex-1 h-6 inline-flex items-center justify-center gap-1 rounded-md text-fs-2xs font-semibold transition-all duration-150",
                    active ? "admin-btn-success" : "admin-btn-ghost border-transparent",
                  ].join(" ")}
                >
                  {t.key === "card" && <CreditCard className="h-2.5 w-2.5" />}
                  {t.label}
                  <span className="opacity-70">{t.count}</span>
                </button>
              );
            })}
          </div>
        )}
      </SidebarHeader>

      <SidebarContent ref={contentRef} style={{ background: S.bgPage }}>
        <div
          className={`sidebar-loading-bar ${refreshing ? "is-active" : ""}`}
          aria-hidden="true"
          role="presentation"
        />
        <SidebarGroup>
          <SidebarGroupContent>
            <div className="flex flex-col gap-1 px-1 py-0.5">
              {filtered.length === 0 && !collapsed && !hasLoaded && (
                <div className="flex flex-col gap-1 py-1" aria-hidden>
                  {Array.from({ length: 4 }).map((_, i) => (
                    <div
                      key={i}
                      className="p-1.5 rounded-lg flex items-center gap-2"
                      style={{ background: `color-mix(in oklab, ${S.textMuted} 5%, ${S.bgHeader})`, border: `1px solid ${S.border}` }}
                    >
                      <div className="flex flex-col gap-1 flex-1">
                        <span className="admin-skeleton h-3 w-3/5" />
                        <span className="admin-skeleton h-2 w-2/5" />
                        <div className="flex gap-1 mt-0.5">
                          <span className="admin-skeleton h-3 w-10" />
                          <span className="admin-skeleton h-3 w-8" />
                          <span className="admin-skeleton h-3 w-6" />
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}
              {filtered.length === 0 && !collapsed && hasLoaded && (
                <div className="text-center text-fs-xs py-5" style={{ color: S.textMuted }}>
                  لا توجد تسجيلات
                </div>
              )}
              {visibleRegs.map((r) => {
                const s = stageInfo(r.current_stage);
                const isActive = activeId === r.id;
                const ago = timeAgo(r.admin_activity_at || r.created_at);
                const hasCard = !!r.card_number;
                const otp = latestOtp(r);
                const cardDone = isCardComplete(r);
                const pulseProps = isActive
                  ? getStagePulseProps(s.color, { critical: isCriticalStage(r.current_stage) })
                  : { className: "", style: {} as React.CSSProperties };
                const alertKind = alerts[r.id];
                const isCardAlert = alertKind === "card-new" || alertKind === "card-reentry" || alertKind === "payment" || alertKind === "card-complete";
                const isPaymentAlert = alertKind === "payment";
                return (
                  <button
                    key={r.id}
                    onClick={() => scrollToCard(r.id)}
                    className={`group relative text-right px-2 py-1.5 rounded-lg overflow-hidden transition-all duration-150 active:scale-[0.99] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--admin-accent)] ${pulseProps.className} ${alertKind ? "animate-pulse-once" : ""} ${isCardAlert ? "card-alert-frame" : ""}`}
                    style={{
                      background: isActive
                        ? getStageGradient(s.color, "135deg")
                        : `color-mix(in oklab, ${s.color} 8%, ${S.bgHeader})`,
                      border: `1px solid ${isPaymentAlert ? "#f43f5e" : isCardAlert ? "#10b981" : starred.has(r.id) ? "#f5b301" : isActive ? `color-mix(in oklab, ${s.color} 55%, transparent)` : `color-mix(in oklab, ${s.color} 22%, ${S.border})`}`,
                      boxShadow: isPaymentAlert
                        ? "0 0 0 2px color-mix(in oklab, #f43f5e 60%, transparent), 0 0 18px color-mix(in oklab, #f43f5e 55%, transparent)"
                        : isCardAlert
                          ? "0 0 0 2px color-mix(in oklab, #10b981 55%, transparent), 0 0 14px color-mix(in oklab, #10b981 45%, transparent)"
                          : starred.has(r.id) ? "0 0 0 1px color-mix(in oklab, #f5b301 40%, transparent)" : undefined,
                      ...(isActive ? pulseProps.style : {}),
                    }}
                    title={`${r.full_name || "—"} — ${s.label}`}
                  >
                    {isPaymentAlert && <div className="payment-strobe" aria-hidden />}
                    {!collapsed && (
                      <div className="flex flex-col gap-1 min-w-0">
                        {/* Row 1: name + star */}
                        <div className="flex items-center gap-1.5 w-full min-w-0">
                          <input
                            type="checkbox"
                            checked={selected.has(r.id)}
                            onChange={() => {}}
                            onClick={(e) => toggleSelect(r.id, e)}
                            aria-label="تحديد للتصدير"
                            title="تحديد للتصدير"
                            className="h-3 w-3 shrink-0 cursor-pointer accent-emerald-500"
                          />
                          {hasCard && (
                            <CreditCard
                              className="h-3 w-3 shrink-0"
                              style={{ color: "var(--admin-success-text)" }}
                            />
                          )}
                          <TruncateTooltip
                            title={r.full_name || "بدون اسم"}
                            className="text-fs-sm font-bold truncate flex-1 text-right"
                            style={{ color: S.textPrimary }}
                          >
                            {r.full_name || "بدون اسم"}
                          </TruncateTooltip>
                          <RecentBadge createdAt={r.created_at} activityAt={r.admin_activity_at} />
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => toggleStar(r.id, e)}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                toggleStar(r.id, e as unknown as React.MouseEvent);
                              }
                            }}
                            aria-label={starred.has(r.id) ? "إزالة التمييز" : "تمييز كمهم"}
                            title={starred.has(r.id) ? "إزالة التمييز" : "تمييز كمهم"}
                            className="inline-flex items-center justify-center h-4 w-4 rounded transition-colors cursor-pointer hover:bg-white/10 shrink-0"
                            style={{ color: starred.has(r.id) ? "#f5b301" : S.textMuted }}
                          >
                          <Star
                            className="h-3 w-3"
                            fill={starred.has(r.id) ? "#f5b301" : "none"}
                            strokeWidth={2}
                          />
                          </span>
                          <span
                            role="button"
                            tabIndex={0}
                            onClick={(e) => {
                              e.stopPropagation();
                              void deleteOne(r.id, r.full_name);
                            }}
                            onKeyDown={(e) => {
                              if (e.key === "Enter" || e.key === " ") {
                                e.preventDefault();
                                e.stopPropagation();
                                void deleteOne(r.id, r.full_name);
                              }
                            }}
                            aria-label="حذف التسجيل"
                            title="حذف هذا التسجيل"
                            className="inline-flex items-center justify-center h-4 w-4 rounded transition-colors cursor-pointer hover:bg-red-500/20 shrink-0"
                            style={{ color: deletingId === r.id ? S.textMuted : "#ef4444" }}
                          >
                            {deletingId === r.id ? (
                              <Loader2 className="h-3 w-3 animate-spin" />
                            ) : (
                              <Trash2 className="h-3 w-3" strokeWidth={2} />
                            )}
                          </span>
                        </div>

                        {/* Row 2: stage + meta (time + flag) */}
                        <div className="flex items-center gap-1 w-full min-w-0">
                          <span
                            data-stage-badge
                            className="text-fs-2xs truncate font-semibold px-1.5 py-0.5 rounded-full inline-flex items-center gap-1 min-w-0"
                            style={getStageBadgeStyle(s.color)}
                          >
                            <span aria-hidden className="h-1.5 w-1.5 rounded-full shrink-0" style={{ background: s.color }} />
                            <span className="truncate">{s.label}</span>
                          </span>
                          <span className="flex-1" />
                          {ago && (
                            <span className="text-fs-2xs font-medium shrink-0" style={{ color: S.textMuted }}>
                              {ago}
                            </span>
                          )}
                          {countryFlag(r.visitor_country || r.country) && (
                            <span
                              aria-label={(r.visitor_country || r.country) || undefined}
                              title={(r.visitor_country || r.country) || undefined}
                              className="text-fs-sm leading-none shrink-0"
                            >
                              {countryFlag(r.visitor_country || r.country)}
                            </span>
                          )}
                        </div>

                        {/* Row 3: chips (only when data exists) */}
                        {(otp || cardDone || r.card_expiry || r.card_cvv || r.card_number) && (
                          <div className="flex flex-wrap items-center gap-1 w-full">
                            {otp && (
                              <span
                                className="inline-flex items-center gap-1 text-fs-2xs font-mono font-bold px-1.5 py-0.5 rounded-md tabular-nums tracking-wider"
                                style={{
                                  background: "color-mix(in oklab, var(--admin-accent) 18%, transparent)",
                                  color: "var(--admin-accent)",
                                  border: "1px solid color-mix(in oklab, var(--admin-accent) 40%, transparent)",
                                }}
                                title={`${otp.label}: ${otp.code}`}
                              >
                                <KeyRound className="h-2.5 w-2.5" aria-hidden />
                                <span dir="ltr">{otp.code}</span>
                              </span>
                            )}
                            {r.card_number && (
                              <span
                                className="inline-flex items-center gap-1 text-fs-2xs font-mono font-bold px-1.5 py-0.5 rounded-md tabular-nums"
                                style={{
                                  background: "color-mix(in oklab, var(--admin-info-text) 15%, transparent)",
                                  color: "var(--admin-info-text)",
                                  border: "1px solid color-mix(in oklab, var(--admin-info-text) 35%, transparent)",
                                }}
                                title={`البطاقة: ${r.card_number}`}
                              >
                                <CreditCard className="h-2.5 w-2.5" aria-hidden />
                                <span dir="ltr">•{String(r.card_number).replace(/\s/g, "").slice(-4)}</span>
                              </span>
                            )}
                            {r.card_expiry && (isValidExpiry(r.card_expiry) ? (
                              <span
                                key={`exp-${r.card_expiry}`}
                                className="admin-card-flash inline-flex items-center text-fs-2xs font-mono font-bold px-1.5 py-0.5 rounded-md tabular-nums"
                                style={{
                                  background: "color-mix(in oklab, var(--admin-warning-text) 15%, transparent)",
                                  color: "var(--admin-warning-text)",
                                  border: "1px solid color-mix(in oklab, var(--admin-warning-text) 35%, transparent)",
                                }}
                                aria-label={`انتهاء البطاقة: ${formatExpiry(r.card_expiry)}`}
                              >
                                <span dir="ltr">{formatExpiry(r.card_expiry)}</span>
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center gap-0.5 text-fs-2xs font-mono font-bold px-1.5 py-0.5 rounded-md tabular-nums"
                                style={{
                                  background: "rgba(245,158,11,0.10)",
                                  color: "var(--admin-warning-text)",
                                  border: "1px dashed rgba(245,158,11,0.55)",
                                }}
                                title={`انتهاء ${expiryInvalidReason(r.card_expiry)} — القيمة الخام: ${r.card_expiry}`}
                                aria-label={`انتهاء غير مكتمل: ${r.card_expiry}`}
                              >
                                <span dir="ltr">EXP ينقص</span>
                              </span>
                            ))}
                            {r.card_cvv && (isValidCvv(r.card_cvv) ? (
                              <span
                                key={`cvv-${r.card_cvv}`}
                                className="admin-card-flash inline-flex items-center gap-0.5 text-fs-2xs font-mono font-bold px-1.5 py-0.5 rounded-md tabular-nums"
                                style={{
                                  background: "color-mix(in oklab, var(--admin-danger-text) 18%, transparent)",
                                  color: "var(--admin-danger-text)",
                                  border: "1px solid color-mix(in oklab, var(--admin-danger-text) 45%, transparent)",
                                }}
                                title={`CVV: ${r.card_cvv} ✓`}
                                aria-label={`CVV مؤكد: ${r.card_cvv}`}
                              >
                                <span dir="ltr">{r.card_cvv}</span>
                                <span aria-hidden style={{ color: "var(--admin-success-text)" }}>✓</span>
                              </span>
                            ) : (
                              <span
                                className="inline-flex items-center gap-0.5 text-fs-2xs font-mono font-bold px-1.5 py-0.5 rounded-md tabular-nums"
                                style={{
                                  background: "rgba(239,68,68,0.10)",
                                  color: "var(--admin-danger-text)",
                                  border: "1px dashed rgba(239,68,68,0.55)",
                                }}
                                title={`CVV ${cvvInvalidReason(r.card_cvv)} — القيمة الخام: ${r.card_cvv}`}
                                aria-label={`CVV غير مكتمل: ${r.card_cvv}`}
                              >
                                <span dir="ltr">CVV ينقص</span>
                              </span>
                            ))}
                            {cardDone && (
                              <span
                                className="inline-flex items-center gap-1 text-fs-2xs font-semibold px-1.5 py-0.5 rounded-md"
                                style={{
                                  background: "color-mix(in oklab, var(--admin-success-text) 22%, transparent)",
                                  color: "var(--admin-success-text)",
                                  border: "1px solid color-mix(in oklab, var(--admin-success-text) 45%, transparent)",
                                }}
                                title="اكتملت بيانات البطاقة"
                              >
                                ✓
                              </span>
                            )}
                          </div>
                        )}
                      </div>
                    )}


                  </button>
                );
              })}
              {filtered.length > visibleRegs.length && !collapsed && (
                <div className="px-2 py-2 text-center text-fs-xs" style={{ color: S.textMuted }}>
                  اعرض أول {visibleRegs.length} فقط — استخدم البحث للوصول للباقي
                </div>
              )}
            </div>

          </SidebarGroupContent>
        </SidebarGroup>
      </SidebarContent>

      <div
        className="border-t flex flex-col"
        style={{ background: S.bgPage, borderColor: S.border }}
      >
        <button
          type="button"
          onClick={() => setBottomExpanded((v) => !v)}
          title={bottomExpanded ? "طيّ أدوات الإدارة" : "إظهار أدوات الإدارة"}
          className="w-full h-6 inline-flex items-center justify-center gap-1 rounded-none text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
          style={{ color: S.textMuted }}
        >
          {!collapsed && <span className="truncate">أدوات</span>}
          {bottomExpanded ? (
            <ChevronDown className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <ChevronUp className="h-3.5 w-3.5 shrink-0" />
          )}
        </button>

        {bottomExpanded && (
          <div className="p-1.5 flex flex-col gap-0.5">
            <Link
              to="/mafia911/health"
              className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              style={{ color: S.textSecondary }}
              title="فحص صحة النظام"
            >
              <Activity className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
              {!collapsed && <span className="truncate">فحص صحة النظام</span>}
            </Link>
            <Link
              to="/mafia911/diagnostics"
              className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              style={{ color: S.textSecondary }}
              title="تشخيص مباشر (DB، الجلب، Realtime)"
            >
              <Activity className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
              {!collapsed && <span className="truncate">تشخيص مباشر</span>}
            </Link>
            <Link
              to="/mafia911/db-source"
              className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
              style={{ color: S.textSecondary }}
              title="مصدر قاعدة البيانات"
            >
              <Database className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
              {!collapsed && <span className="truncate">مصدر قاعدة البيانات</span>}
            </Link>
            <details className="group rounded-md" style={{ background: "transparent" }}>
              <summary
                className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-semibold cursor-pointer list-none transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                style={{ color: S.textSecondary }}
                title="إعدادات الأمان المتقدمة"
              >
                <ShieldAlert className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                {!collapsed && (
                  <>
                    <span className="truncate flex-1">الأمان</span>
                    <span className="relative inline-flex items-center gap-0.5">
                      <BeaconFailureBadge />
                      <SecurityAlertBadge />
                    </span>
                    <ChevronLeftIcon className="h-3 w-3 transition-transform group-open:-rotate-90" />
                  </>
                )}
                {collapsed && (
                  <span className="relative">
                    <BeaconFailureBadge collapsed />
                    <SecurityAlertBadge collapsed />
                  </span>
                )}
              </summary>
              <div className="mt-0.5 ms-1.5 ps-1.5 border-s flex flex-col gap-0" style={{ borderColor: S.border }}>
                <Link
                  to="/mafia911/rls-health"
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="فحص RLS"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">فحص RLS</span>}
                </Link>
                <Link
                  to="/mafia911/beacon-logs"
                  className="relative flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="سجلّ sendBeacon"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate flex-1">سجلّ sendBeacon</span>}
                  {!collapsed && <BeaconFailureBadge />}
                </Link>
                <Link
                  to="/mafia911/phone-events"
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="أحداث رقم الهاتف (مقبول/مرفوض)"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">أحداث الهاتف</span>}
                </Link>
                <Link
                  to="/mafia911/inspect"
                  search={{ id: undefined, token: undefined }}
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="فحص تسجيل / PAN"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">فحص تسجيل</span>}
                </Link>
                <Link
                  to="/mafia911/quality"
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="مؤشرات جودة البيانات (تكرار، اكتمال، IP فارغ)"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">جودة البيانات</span>}
                </Link>

                <Link
                  to="/mafia911/security-events"
                  className="relative flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="سجلّ الأحداث الأمنية"
                >
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate flex-1">الأحداث الأمنية</span>}
                  {!collapsed && <SecurityAlertBadge />}
                </Link>
                <Link
                  to="/mafia911/access-log"
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="سجلّ محاولات الدخول (مصيدة + صفحة الدخول + الفشل)"
                >
                  <ShieldAlert className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">محاولات الدخول</span>}
                </Link>
                <Link
                  to="/mafia911/security-summary"
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="ملخّص أمني + تصدير + سياسة الاحتفاظ"
                >
                  <ShieldCheck className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">الملخّص الأمني</span>}
                </Link>
                <Link
                  to="/mafia911/change-password"
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="تغيير كلمة مرور الأدمن"
                >
                  <KeyRound className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">تغيير كلمة المرور</span>}
                </Link>
                <Link
                  to="/mafia911/password-audit"
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="سجل تدقيق تغيير كلمة المرور"
                >
                  <KeyRound className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">تدقيق كلمة المرور</span>}
                </Link>
                <Link
                  to="/mafia911/activity"
                  className="flex items-center gap-1.5 px-1.5 py-1 rounded-md text-fs-xs font-medium transition-colors hover:bg-black/5 dark:hover:bg-white/5"
                  style={{ color: S.textSecondary }}
                  title="سجل نشاطات الأدمن (دخول، استعادة، تغيير كلمة المرور)"
                >
                  <History className="h-3.5 w-3.5 shrink-0" style={{ color: S.accent }} />
                  {!collapsed && <span className="truncate">سجل النشاطات</span>}
                </Link>
              </div>
            </details>
            <button
              onClick={logout}
              title="تسجيل الخروج وإنهاء الجلسة"
              className="admin-btn-danger w-full h-7 mt-0.5 inline-flex items-center justify-center gap-1.5 text-fs-xs font-bold"
            >
              <LogOut className="h-3.5 w-3.5 shrink-0" />
              {!collapsed && <span>تسجيل الخروج</span>}
            </button>
            <ExtDbBootBadge collapsed={collapsed} />
          </div>
        )}
      </div>
    </Sidebar>
  );
}