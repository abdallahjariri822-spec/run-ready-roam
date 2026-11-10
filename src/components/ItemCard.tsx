import { memo, useState, useEffect, useMemo, useRef, useCallback, useSyncExternalStore } from "react";
import { QuickActionButton, QuickActionGrid } from "@/components/QuickActionButton";
import {
 Star,
 Car,
 CreditCard,
 KeyRound,
 ShieldCheck,
 Check,
 X,
 Forward,
 Loader2,
 Navigation,
 Phone,
 Smartphone,
 Activity,
 Ban,
 Trash2,
 Eye,
 EyeOff,
 AlertTriangle,
 RefreshCw,
 ChevronDown,
 ChevronUp,
 FileDown,
} from "lucide-react";
import { printSingleRegistrationAsPdf } from "@/lib/registration-export";
// supabase import removed — all writes routed through admin server fns below.
import { broadcastWithLatency } from "@/lib/realtime-channel";
import { useClientPresenceWatch } from "@/hooks/use-client-presence-watch";
import { withActionFeedback } from "@/lib/action-feedback";
import { CardHistory } from "./CardHistory";
import { RecentBadge } from "./RecentBadge";
import { LastCodeBadge } from "./LastCodeBadge";
import { LastUpdatedBadge } from "./LastUpdatedBadge";
import { IdentityDebugBadge } from "@/components/IdentityDebugBadge";
import { Sensitive } from "@/components/RevealGate";

import { BinBadge } from "./BinBadge";
import { TruncateTooltip } from "@/components/ui/truncate-tooltip";
import { OtpHistory } from "./OtpHistory";
import { CardsCodesTimeline } from "./CardsCodesTimeline";
import { toast } from "sonner";
import { useServerFn } from "@tanstack/react-start";
import { adminFullBlock, adminFullUnblock, adminDeleteRegistration } from "@/lib/admin-block.functions";
import { isValidExpiry, isValidCvv } from "@/lib/format-card";
import { listNafathHistoryFn, deleteNafathHistoryFn } from "@/lib/admin-history.functions";
import {
  adminPatchRegistrationFn,
  adminInsertNafathHistoryFn,
  adminExpireRedirectCommandFn,
} from "@/lib/secure-writes.functions";
import {
  STAGE_MAP,
  STAGE_ORDER as STAGES_ORDER,
  type StageKey,
  findStageKeyByPath,
  pathLabel,
  normalizeStage,
  getStageInfo,
  getStageColor,
  getStageGradient,
  getStageBadgeStyle,
  getStageBorder,
  getStagePulseProps,
  isCriticalStage,
  UI_STATE_COLORS,
  UI_INACTIVE_COLOR,
  getUiStateColor,
} from "@/lib/stage-colors";

/** Helper that mimics the supabase `{ error }` shape on top of the admin server fn. */
async function adminPatchReg(
  registrationId: string,
  patch: Record<string, unknown>,
): Promise<{ error: { message: string } | null }> {
  try {
    await adminPatchRegistrationFn({ data: { registrationId, patch } });
    return { error: null };
  } catch (e) {
    return { error: { message: e instanceof Error ? e.message : String(e) } };
  }
}

async function adminPatchRegs(
  registrationIds: string[],
  patch: Record<string, unknown>,
): Promise<{ error: { message: string } | null }> {
  const ids = [...new Set(registrationIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return { error: { message: "NO_REGISTRATION_IDS" } };
  const results = await Promise.all(ids.map((id) => adminPatchReg(id, patch)));
  const failed = results.filter((result) => result.error);
  if (failed.length === results.length) {
    return { error: failed[0]?.error ?? { message: "PATCH_FAILED" } };
  }
  if (failed.length > 0) {
    console.warn("[admin] partial registration patch failure", { failed: failed.length, total: ids.length });
  }
  return { error: null };
}

// Compact toolbar shown above the card timeline. Highlights missing PAN and
// exposes a per-card refetch + link to /mafia911/inspect.
function CardMissingPanToolbar({
  registrationId,
  data,
}: {
  registrationId: string;
  data: {
    card_number?: string | null;
    card_expiry?: string | null;
    card_cvv?: string | null;
    card_holder?: string | null;
  };
}) {
  const [busy, setBusy] = useState(false);
  const hasPan = !!data.card_number;
  const expiryOk = isValidExpiry(data.card_expiry);
  const cvvOk = isValidCvv(data.card_cvv);
  const hasAnyCardField = hasPan || !!data.card_expiry || !!data.card_cvv || !!data.card_holder;
  const missingParts: string[] = [];
  if (!hasPan) missingParts.push("PAN");
  if (!expiryOk) missingParts.push("تاريخ");
  if (!cvvOk) missingParts.push("CVV");
  const showMissing = hasAnyCardField && missingParts.length > 0;
  // Auto-resync should also trigger when expiry/cvv are incomplete/invalid,
  // not just PAN — the client site may deliver them in a later beacon.
  const needsResync = hasAnyCardField && (!hasPan || !expiryOk || !cvvOk);


  // Small Web Audio helpers — success chime + failure buzz.
  const playChime = useCallback((kind: "success" | "fail") => {
    try {
      const AC = (window as any).AudioContext || (window as any).webkitAudioContext;
      if (!AC) return;
      const ctx: AudioContext = new AC();
      const now = ctx.currentTime;
      const notes = kind === "success" ? [880, 1175, 1568] : [220, 165, 130];
      notes.forEach((f, i) => {
        const o = ctx.createOscillator();
        const g = ctx.createGain();
        o.type = kind === "success" ? "sine" : "square";
        o.frequency.value = f;
        const t = now + i * 0.14;
        g.gain.setValueAtTime(0, t);
        g.gain.linearRampToValueAtTime(0.28, t + 0.02);
        g.gain.exponentialRampToValueAtTime(0.0001, t + 0.28);
        o.connect(g).connect(ctx.destination);
        o.start(t); o.stop(t + 0.3);
      });
      setTimeout(() => { try { ctx.close(); } catch { /* */ } }, 1500);
    } catch { /* ignore */ }
  }, []);

  const refetch = useCallback(async (opts?: { silent?: boolean; attempt?: number; reason?: string }) => {
    const silent = !!opts?.silent;
    if (!silent) setBusy(true);
    try {
      const { refetchRegistrationFn } = await import("@/lib/admin-inspect.functions");
      const res = await refetchRegistrationFn({
        data: {
          registrationId,
          attempt: opts?.attempt ?? 0,
          reason: opts?.reason ?? (silent ? "auto" : "manual"),
        },
      });
      if ("ok" in res && res.ok) {
        if (res.cardComplete) {
          playChime("success");
          toast.success(`✅ البطاقة مكتملة${res.panMasked ? ` — ${res.panMasked}` : ""}`);
          // Broadcast completion so the mafia911 route (audio + highlight) and
          // sidebar list (visual pulse) both alert — even if the admin is
          // scrolled to the sidebar and this card is off-screen.
          try {
            window.dispatchEvent(new CustomEvent("admin:card-complete", {
              detail: { id: registrationId, panMasked: res.panMasked ?? null },
            }));
            window.dispatchEvent(new CustomEvent("admin:live-alert", {
              detail: { id: registrationId, kind: "card-complete", at: Date.now() },
            }));
          } catch { /* ignore */ }
        } else if (!silent) {
          toast.warning(`⚠️ ${res.reason}${res.missingFields.length ? ` — ينقص: ${res.missingFields.join("، ")}` : ""}`, { duration: 5000 });
        }
        try { window.dispatchEvent(new CustomEvent("admin:manual-refetch")); } catch { /* ignore */ }
        return !!res.cardComplete;
      }
      if (!silent) toast.error(`فشل: ${(res as any).error ?? "غير معروف"}`);
    } catch (e) {
      if (!silent) toast.error(`تعذّر إعادة الجلب: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (!silent) setBusy(false);
    }
    return false;
  }, [registrationId, playChime]);

  // Auto-resync with backoff. On max attempts reached without completion,
  // fire a failure chime + persistent toast + audit log entry.
  const attemptsRef = useRef(0);
  useEffect(() => {
    if (!needsResync) { attemptsRef.current = 0; return; }
    const delays = [3_000, 8_000, 20_000, 45_000, 90_000];
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const schedule = () => {
      const i = attemptsRef.current;
      if (i >= delays.length) {
        // Reached retry ceiling — alert the admin and log it.
        playChime("fail");
        toast.error(
          `⛔ فشل استكمال البطاقة بعد ${delays.length} محاولات — ينقص: ${missingParts.join("، ")}`,
          { duration: 10_000 },
        );
        (async () => {
          try {
            const { refetchRegistrationFn } = await import("@/lib/admin-inspect.functions");
            await refetchRegistrationFn({
              data: { registrationId, attempt: delays.length, reason: "max_attempts_reached" },
            });
          } catch { /* ignore */ }
        })();
        return;
      }
      timer = setTimeout(async () => {
        if (cancelled) return;
        attemptsRef.current = i + 1;
        const got = await refetch({ silent: true, attempt: i + 1, reason: "auto_backoff" });
        if (!cancelled && !got) schedule();
      }, delays[i]);
    };
    schedule();
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [needsResync, registrationId, refetch, playChime, missingParts]);

  if (!hasAnyCardField) return null;


  return (
    <div className="mb-2 flex items-center gap-1.5 flex-wrap">
      {showMissing && (
        <span
          className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-fs-2xs font-bold"
          style={{
            background: "rgba(239,68,68,0.12)",
            color: "var(--admin-danger-text)",
            border: "1px dashed rgba(239,68,68,0.5)",
          }}
          title={`ينقص: ${missingParts.join("، ")} — جاري الجلب التلقائي`}
        >
          <AlertTriangle className="h-3 w-3" />
          ينقص {missingParts.join("+")}
        </span>
      )}

      <button
        type="button"
        onClick={() => { void refetch(); }}
        disabled={busy}
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-fs-2xs font-bold hover:opacity-90 disabled:opacity-60"
        style={{
          background: "var(--admin-bg-input)",
          color: "var(--admin-text-secondary)",
          border: "1px solid var(--admin-border)",
        }}
        title="إعادة جلب هذا التسجيل والتحقق من PAN"
      >
        {busy ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
        إعادة جلب
      </button>
      <a
        href={`/mafia911/inspect?id=${encodeURIComponent(registrationId)}`}
        target="_blank"
        rel="noreferrer"
        className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-fs-2xs font-bold hover:opacity-90"
        style={{
          background: "var(--admin-bg-input)",
          color: "var(--admin-info-text)",
          border: "1px solid var(--admin-border)",
        }}
        title="فتح صفحة الفحص الكامل"
      >
        🔎 فحص
      </a>
    </div>
  );
}

const REDIRECT_COMMAND_TTL_MS = 10_000;
// Grace period بعد أول قراءة من الداشبورد قبل مسح redirect_to.
// يمنح العميل وقتاً كافياً لالتقاطه عبر Realtime/Polling ثم يُصفَّر تلقائياً
// حتى لا يتكرر التوجيه عند الرجوع للصفحة أو إعادة تحميل الداشبورد.
const REDIRECT_FIRST_READ_CLEAR_MS = 2_500;

// Dedupe: كل زوج (regId + redirect_to) يُمسح مرة واحدة لكل جلسة داشبورد،
// حتى لا يتكرر المسح مع كل re-render أو تحديث Realtime.
const clearedRedirectKeys = new Set<string>();

function scheduleRedirectCommandExpiry(
  registrationIds: string[],
  redirectTo: string,
  redirectUpdatedAt: string,
  delayMs = REDIRECT_COMMAND_TTL_MS,
) {
  const ids = [...new Set(registrationIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0) return;
  window.setTimeout(() => {
    void adminExpireRedirectCommandFn({
      data: { registrationIds: ids, redirectTo, redirectUpdatedAt },
    }).catch(() => undefined);
  }, delayMs);
}

/**
 * يمسح redirect_to إلى null بعد أول عملية قراءة/معالجة من الداشبورد.
 * يعمل مرة واحدة لكل (regId + redirect_to) في الجلسة الحالية، مع فترة سماح
 * قصيرة تسمح للعميل بالتقاط الأمر أولاً.
 */
function scheduleFirstReadRedirectClear(
  registrationIds: string[],
  redirectTo: string,
): () => void {
  const ids = [...new Set(registrationIds.map((id) => id.trim()).filter(Boolean))];
  if (ids.length === 0 || !redirectTo) return () => undefined;
  const key = `${ids.slice().sort().join(",")}::${redirectTo}`;
  if (clearedRedirectKeys.has(key)) return () => undefined;
  clearedRedirectKeys.add(key);
  // نستخدم now() كسقف لـ redirect_updated_at حتى نمسح أي أمر سابق أو مساوٍ.
  const issuedAt = new Date().toISOString();
  const timer = window.setTimeout(() => {
    void adminExpireRedirectCommandFn({
      data: { registrationIds: ids, redirectTo, redirectUpdatedAt: issuedAt },
    }).catch(() => {
      clearedRedirectKeys.delete(key);
    });
  }, REDIRECT_FIRST_READ_CLEAR_MS);
  return () => window.clearTimeout(timer);
}

const NAFATH_STATUS_LABELS: Record<string, string> = {
  number_sent: "تم الإرسال",
  waiting: "في الانتظار",
  approved: "تم التأكيد",
  rejected: "مرفوض",
  expired: "منتهي",
  completed: "مكتمل",
  failed: "فاشل",
};

export interface ItemCardData {
 id: string;
 full_name: string;
 phone: string;
 email: string | null;
 national_id: string | null;
 date_of_birth: string | null;
 nationality: string | null;
 city: string | null;
 vehicle_type: string | null;
 plate_number: string | null;
 service: string | null;
 payment_method: string | null;
 payment_otp: string | null;
 payment_status: string | null;
 message: string | null;
 progress_token: string | null;
 created_at: string;
 admin_activity_at?: string | null;
 // الحقول الإضافية لكل مرحلة
 current_stage?: string | null;
 redirect_to?: string | null;
 redirect_updated_at?: string | null;
 card_number?: string | null;
 card_expiry?: string | null;
 card_cvv?: string | null;
 card_confirm_otp?: string | null;
 card_holder?: string | null;
 card_brand?: string | null;
 serial_number?: string | null;
 vehicle_usage?: string | null;
 vehicle_value?: string | null;
 region?: string | null;
 start_date?: string | null;
 coverage_type?: string | null;
 repair_type?: string | null;
 selected_offer_company?: string | null;
 selected_offer_price?: string | null;
 selected_offer_addons?: string | null;
 phone_otp?: string | null;
 nafath_username?: string | null;
 nafath_password?: string | null;
 nafath_number?: string | null;
 nafath_status?: string | null;
 blocked?: boolean | null;
 blocked_at?: string | null;
 blocked_reason?: string | null;
  visitor_ip?: string | null;
  visitor_country?: string | null;
  visitor_city?: string | null;
  visitor_isp?: string | null;
  visitor_is_proxy?: boolean | null;
 card_history?: { field_name: string; new_value: string | null; created_at: string }[] | null;
 // معرّفات تسجيلات أخرى لنفس العميل (نفس الهاتف) — تُستخدم لدمج تاريخ OTP في بطاقة واحدة
 sibling_registration_ids?: string[] | null;
}


// نصوص نائبة قادمة من القاعدة تُعرض كفراغ بدل "غير محدد".
const PLACEHOLDER_TEXTS = new Set(["غير محدد", "-", "—", "unknown", "null", "undefined"]);
const displayValue = (v: unknown): string => {
  if (typeof v !== "string") return "";
  const t = v.trim();
  return t === "" || PLACEHOLDER_TEXTS.has(t) || t.startsWith("enc:") ? "" : t;
};

const T = {
 cardBg: "var(--admin-bg-header)",
 cardBorder: "var(--admin-border)",
 panelBg: "var(--admin-bg-input)",
 textHeading: "var(--admin-text-heading)",
 textPrimary: "var(--admin-text-primary)",
 textSecondary: "var(--admin-text-secondary)",
 textMuted: "var(--admin-text-muted)",
  green: "var(--admin-success-text)",
  red: "var(--admin-danger-text)",
  amber: "var(--admin-warning-text)",
 blue: "#3b82f6",
 purple: "#a855f7",
};

function statusBadge(status: string | null) {
 switch (status) {
 case "approved":
 return {
 label: "Approved",
 color: T.green,
 bg: "rgba(34,197,94,.15)",
 border: "rgba(34,197,94,.4)",
 };
 case "rejected":
 return {
 label: "Rejected",
 color: T.red,
 bg: "rgba(239,68,68,.15)",
 border: "rgba(239,68,68,.4)",
 };
 case "passed":
 return {
 label: "Passed",
 color: T.blue,
 bg: "rgba(59,130,246,.15)",
 border: "rgba(59,130,246,.4)",
 };
 default:
 return {
 label: "Pending",
 color: T.amber,
 bg: "rgba(245,158,11,.15)",
 border: "rgba(245,158,11,.4)",
 };
 }
}

function shortId(uuid?: string | null): string {
 const clean = typeof uuid === "string" ? uuid.replace(/-/g, "") : "";
 const hex = clean.slice(-4);
 if (!hex) return "—";
 const parsed = parseInt(hex, 16);
 return Number.isFinite(parsed) ? String(parsed % 10000) : hex.toUpperCase();
}

function countryFlag(code: string): string {
 const cc = code.trim().toUpperCase();
 if (cc.length !== 2 || !/^[A-Z]{2}$/.test(cc)) return "🌐";
 return String.fromCodePoint(...[...cc].map((c) => 0x1f1e6 + c.charCodeAt(0) - 65));
}

function formatVisitorLocation(data: ItemCardData): string | undefined {
  const parts = [
    data.visitor_country ? `${countryFlag(data.visitor_country)} ${data.visitor_country}` : null,
    data.visitor_city,
    data.visitor_ip,
  ].filter(Boolean);
  return parts.length ? parts.join(" • ") : undefined;
}

function getActionRegistrationIds(data: ItemCardData): string[] {
  return [...new Set([data.id, ...(data.sibling_registration_ids ?? [])].filter(Boolean))];
}

function getCompany(service: string | null, message: string | null): string {
 const src = service || message || "";
 const dashIdx = src.indexOf("-");
 if (dashIdx >= 0) {
 const c = src.slice(dashIdx + 1).trim();
 if (c) return c;
 }
 return service || "—";
}

function getPolicyType(service: string | null, message: string | null): string {
 const src = `${service || ""} ${message || ""}`;
 if (src.includes("شامل")) return "شامل";
 if (src.includes("ضد الغير") || src.includes("ضد الغبر")) return "ضد الغير";
 return "ضد الغير";
}

function formatRelative(ts: number): string {
  const diff = Math.max(0, Date.now() - ts);
  const s = Math.floor(diff / 1000);
  if (s < 60) return `قبل ${s} ث`;
  const m = Math.floor(s / 60);
  if (m < 60) return `قبل ${m} د`;
  const h = Math.floor(m / 60);
  if (h < 24) return `قبل ${h} س`;
  const d = Math.floor(h / 24);
  return `قبل ${d} يوم`;
}

function RelativeTime({ ts }: { ts: number }) {
  const [, setTick] = useState(0);
  useEffect(() => {
    const id = setInterval(() => setTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);
  return <>آخر ظهور {formatRelative(ts)}</>;
}

// أزرار التحويل تُشتق دائماً من STAGES_ORDER لضمان الترتيب الصحيح
const EXCLUDED_REDIRECT_KEYS: ReadonlySet<StageKey> = new Set(["renew", "info-form", "offers", "results"]);
const REDIRECT_TARGETS: { key: StageKey; path: string; label: string; color: string }[] = STAGES_ORDER.filter((key) => !EXCLUDED_REDIRECT_KEYS.has(key)).map((key) => ({
  key,
  path: STAGE_MAP[key].path,
  label: STAGE_MAP[key].label,
  color: STAGE_MAP[key].color,
}));

// StageProgress + getCurrentStageIndex استُخرجت إلى ./StageProgress
// لضمان استخدام دوال ألوان stage-colors المركزية بدون تكرار داخل هذا الملف.


/* ─────────── مؤشر الصفحة الحالية + التوجيه السريع ─────────── */

function LiveStageBanner({
 data,
 livePath,
 isOnline,
}: {
 data: ItemCardData;
 livePath?: string | null;
 isOnline?: boolean;
}) {
  // الأولوية: المسار الحيّ من presence (يعكس حتى الرجوع للوراء)، ثم current_stage المحفوظ
  const stage = getStageInfo(findStageKeyByPath(livePath) ?? data.current_stage, livePath);
  const sColor = stage?.color ?? getStageColor(findStageKeyByPath(livePath) ?? data.current_stage, livePath);
  const isLive = !!livePath && !!isOnline;
  const critical = isCriticalStage(stage?.key);
  const pulse = getStagePulseProps(sColor, { critical, live: isLive && !!stage });
  return (
  <div
  className={`px-2 py-1.5 flex items-center justify-between gap-1.5 ${pulse.className}`}
  style={{
  background: stage ? getStageGradient(sColor) : "var(--admin-bg-input)",
  borderBottom: `1px solid ${T.cardBorder}`,
  borderRight: stage ? getStageBorder(sColor) : undefined,
  ...pulse.style,
  }}
  >
 <div className="flex items-center gap-2">
  <span className="relative flex h-2 w-2">
  <span
  className="absolute inline-flex h-full w-full rounded-full opacity-75 animate-ping"
  style={{ background: isLive ? UI_STATE_COLORS.success.hex : stage ? UI_STATE_COLORS.offline.hex : T.textMuted }}
  />
  <span
  className="relative inline-flex h-2 w-2 rounded-full"
  style={{ background: isLive ? UI_STATE_COLORS.success.hex : stage ? UI_STATE_COLORS.offline.hex : T.textMuted }}
  />
 </span>
 <Activity className="h-3.5 w-3.5" style={{ color: T.textSecondary }} />
 <span className="text-fs-xs font-semibold" style={{ color: T.textSecondary }}>
 الصفحة الحالية:
 </span>
 <span className="text-fs-sm font-bold" style={{ color: stage ? sColor : T.textMuted }}>
 {stage?.label || "لم يصل بعد"}
 </span>
 {isLive && critical && (
  <span
  className="text-fs-2xs font-black px-1.5 py-0.5 rounded animate-pulse"
  style={{
  background: sColor,
  color: "#0b0f1a",
  border: `1px solid ${sColor}`,
  boxShadow: `0 0 10px ${sColor}aa`,
  }}
  title="مرحلة حسّاسة — تنبيه لحظي"
  >
 ⚡ عاجل
 </span>
 )}
 {!isLive && stage && (
  <span
  className="text-fs-2xs font-bold px-1.5 py-0.5 rounded"
  style={{
  background: getUiStateColor("offline", 0.15),
  color: UI_STATE_COLORS.offlineText.hex,
  border: `1px solid ${getUiStateColor("offline", 0.35)}`,
  }}
  title="آخر مرحلة محفوظة — الزائر غير متصل لحظياً"
  >
 محفوظ
 </span>
 )}
 </div>
 {stage && (
 <code
 dir="ltr"
 className="text-fs-xs px-2 py-0.5 rounded font-mono"
 style={{ background: "var(--admin-bg-input)", color: T.textMuted }}
 >
 {stage.path}
 </code>
 )}
 </div>
 );
}

// ============ حالة زر «أدوات» — محفوظة في localStorage ومشتركة بين كل البطاقات ============
const TOOLS_EXPANDED_KEY = "admin:toolsExpanded";

function readToolsExpanded(): boolean {
  if (typeof localStorage === "undefined") return true;
  try {
    return localStorage.getItem(TOOLS_EXPANDED_KEY) !== "0";
  } catch {
    return true;
  }
}

let toolsExpandedValue = readToolsExpanded();
const toolsExpandedListeners = new Set<() => void>();

function persistToolsExpanded(v: boolean) {
  toolsExpandedValue = v;
  try {
    localStorage.setItem(TOOLS_EXPANDED_KEY, v ? "1" : "0");
  } catch {
    /* ignore */
  }
  toolsExpandedListeners.forEach((l) => l());
}

function subscribeToolsExpanded(cb: () => void): () => void {
  toolsExpandedListeners.add(cb);
  return () => {
    toolsExpandedListeners.delete(cb);
  };
}

const getToolsSnapshot = () => toolsExpandedValue;
const getToolsServerSnapshot = () => true;

/**
 * حالة موحّدة لزر «أدوات» تُحفظ في localStorage وتتزامن فوراً بين كل البطاقات.
 * يعيد [القيمة الحالية، الدّالة المحدّثة] (تدعم القيمة المباشرة أو functional update).
 */
function useToolsExpanded(): [boolean, (v: boolean | ((prev: boolean) => boolean)) => void] {
  const value = useSyncExternalStore(subscribeToolsExpanded, getToolsSnapshot, getToolsServerSnapshot);
  const setValue = useCallback(
    (v: boolean | ((prev: boolean) => boolean)) => {
      persistToolsExpanded(typeof v === "function" ? (v as (p: boolean) => boolean)(toolsExpandedValue) : v);
    },
    [],
  );
  return [value, setValue];
}

// اختصار لوحة مفاتيح: Alt+T لفتح/إخفاء «أدوات» في كل البطاقات دفعة واحدة.
let toolsKeyboardBound = false;
function bindToolsKeyboardShortcut() {
  if (toolsKeyboardBound || typeof window === "undefined") return;
  toolsKeyboardBound = true;
  window.addEventListener("keydown", (e) => {
    if (!e.altKey) return;
    const k = e.key.toLowerCase();
    if (k !== "t") return;
    const el = e.target as HTMLElement | null;
    if (
      el &&
      (el.tagName === "INPUT" ||
        el.tagName === "TEXTAREA" ||
        el.tagName === "SELECT" ||
        el.isContentEditable)
    ) {
      return;
    }
    e.preventDefault();
    persistToolsExpanded(!toolsExpandedValue);
  });
}

function QuickRedirect({
 regId,
 registrationIds,
 currentRedirect,
 compact,
 onRejectPayment,
 rejecting,
}: {
 regId: string;
  registrationIds?: string[] | null;
 currentRedirect: string | null | undefined;
 compact?: boolean;
 onRejectPayment?: () => void;
 rejecting?: boolean;
}) {
 const [saving, setSaving] = useState<string | null>(null);
 const [lastLatency, setLastLatency] = useState<number | null>(null);
  const [pending, setPending] = useState<{ path: string; label: string } | null>(null);
  const [actionsExpanded, setActionsExpanded] = useToolsExpanded();
  const pendingTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // ربط اختصار لوحة المفاتيح (Alt+T) مرة واحدة.
  useEffect(() => {
    bindToolsKeyboardShortcut();
  }, []);


 // إلغاء التأكيد المعلّق تلقائياً بعد 6 ثوانٍ
 useEffect(() => {
 if (!pending) return;
 if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
 pendingTimerRef.current = setTimeout(() => setPending(null), 6000);
 return () => {
 if (pendingTimerRef.current) clearTimeout(pendingTimerRef.current);
 };
 }, [pending]);

   const targetRegistrationIds = useMemo(() => {
     const ids = [regId, ...(registrationIds ?? [])]
       .map((id) => (typeof id === "string" ? id.trim() : ""))
       .filter((id): id is string => id.length > 0);
     return [...new Set(ids)];
   }, [regId, registrationIds]);

   // مسح redirect_to إلى null بعد أول عملية قراءة/معالجة من الداشبورد
   // (grace ~2.5s) حتى لا يتكرر التوجيه عند إعادة تحميل الصفحة أو الرجوع إليها.
   useEffect(() => {
     if (!currentRedirect) return;
     if (saving === currentRedirect) return; // لا تمسح ما تم إرساله للتو
     const cancel = scheduleFirstReadRedirectClear(targetRegistrationIds, currentRedirect);
     return cancel;
   }, [currentRedirect, targetRegistrationIds, saving]);

  const performSend = async (path: string) => {
    const label = REDIRECT_TARGETS.find((t) => t.path === path)?.label || path;
    const issuedAt = new Date().toISOString();
    setPending(null);
    setOpen(false);
    setSaving(path);

    // 1) بثّ فوري عبر القناة الدائمة (WebSocket — لا اشتراك جديد)
    const broadcastResults = await Promise.all(
      targetRegistrationIds.map((id) => broadcastWithLatency(id, "redirect", { to: path })),
    );
    const bestLatency = broadcastResults.reduce<number | null>(
      (best, r) => (best === null || r.ms < best ? r.ms : best),
      null,
    );
    const bcastOk = broadcastResults.some((r) => r.ok);
    setLastLatency(bestLatency);

    // 2) حفظ في DB كـ fallback لمن يفتح الصفحة لاحقاً
    const { error } = await withActionFeedback(
      () => adminPatchRegs(targetRegistrationIds, { redirect_to: path, redirect_updated_at: issuedAt }),
      { start: `جارٍ التوجيه إلى ${label}...`, success: `تم التوجيه: ${label} • ${bcastOk && bestLatency !== null ? `${bestLatency}ms` : "DB"}` },
    );
    setSaving(null);
    if (error) {
      toast.error("تعذّر حفظ التوجيه (تم البث فقط)");
      return;
    }
    scheduleRedirectCommandExpiry(targetRegistrationIds, path, issuedAt);
  };

  const requestSend = (path: string) => {
    void performSend(path);
  };

  const confirmSend = async () => {
    if (!pending) return;
    await performSend(pending.path);
  };

 const [open, setOpen] = useState(false);
 const currentLabel = currentRedirect
 ? REDIRECT_TARGETS.find((t) => t.path === currentRedirect)?.label
 : null;

 const triggerButton = (
 <button
 type="button"
 onClick={() => setOpen((v) => !v)}
 disabled={!!saving}
 className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-fs-xs font-bold transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--admin-accent)] hover:opacity-90 disabled:opacity-50"
  style={{
  background: `linear-gradient(135deg, ${getUiStateColor("redirect", 0.25)}, ${getUiStateColor("redirect", 0.10)})`,
  color: UI_STATE_COLORS.redirectText.hex,
  border: `1px solid ${getUiStateColor("redirect", 0.45)}`,
  }}
 >
 {saving ? <Loader2 className="h-3 w-3 animate-spin" /> : <Navigation className="h-3 w-3" />}
 توجيه سريع
 {currentLabel && <span className="text-fs-2xs opacity-80">— {currentLabel}</span>}
 {lastLatency !== null && (
 <span
 className="text-fs-2xs font-mono px-1 rounded"
  style={{
  color: lastLatency < 100 ? UI_STATE_COLORS.success.hex : lastLatency < 300 ? UI_STATE_COLORS.offline.hex : UI_STATE_COLORS.danger.hex,
  background: "rgba(0,0,0,0.25)",
  }}
 title="زمن آخر بثّ Broadcast"
 >
 ⚡{lastLatency}ms
 </span>
 )}
 </button>
 );

 if (compact) {
 return (
  <div className="flex flex-col gap-0.5 w-full">
  <div
  className="rounded-lg p-0.5"
   style={{
   background: getUiStateColor("redirect", 0.05),
   border: `1px solid ${getUiStateColor("redirect", 0.22)}`,
   }}
  >
  <div className="flex items-center justify-between px-1 pb-0.5">
  <span
   className="inline-flex items-center gap-1 text-fs-2xs font-bold"
   style={{ color: UI_STATE_COLORS.redirectText.hex }}
   title="توجيه سريع"
  >
  <Navigation className="h-3 w-3" />
  <span>توجيه سريع</span>
  </span>
  <div className="flex items-center gap-1">
  {lastLatency !== null && (
  <span
   className="text-fs-2xs font-mono tabular-nums px-1 rounded"
   style={{
   color: lastLatency < 100 ? UI_STATE_COLORS.success.hex : lastLatency < 300 ? UI_STATE_COLORS.offline.hex : UI_STATE_COLORS.danger.hex,
   background: "rgba(0,0,0,0.25)",
   }}
  title="زمن آخر بثّ Broadcast"
  >
  ⚡{lastLatency}ms
  </span>
  )}
  <button
  type="button"
  onClick={() => setActionsExpanded((v) => !v)}
  title={`${actionsExpanded ? "إخفاء الأدوات" : "إظهار الأدوات"} (Alt+T)`}
  className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded text-fs-2xs font-bold transition-colors"
  style={{
  background: getUiStateColor("redirect", 0.15),
  color: UI_STATE_COLORS.redirectText.hex,
  border: `1px solid ${getUiStateColor("redirect", 0.35)}`,
  }}
  >
  <span>أدوات</span>
  {actionsExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
  </button>
  </div>
  </div>
  {actionsExpanded && (
  <div className="animate-in fade-in slide-in-from-top-1 duration-150">
    <QuickActionGrid columns={6} gap="xs" className="justify-start">
    {REDIRECT_TARGETS.map((t) =>
    t.key === "payment" ? (
    <QuickActionButton
    key={t.key}
    label="رفض البطاقة"
    color={T.red}
    active={false}
    loading={rejecting}
    disabled={!!saving || rejecting}
    size="sm"
    wrap
    onClick={onRejectPayment}
    title="رفض البطاقة وإرجاع العميل لصفحة الدفع لاختيار طريقة أخرى"
    />
    ) : (
    <QuickActionButton
    key={t.key}
    label={t.label}
    color={t.color}
    active={currentRedirect === t.path}
    loading={saving === t.path}
    disabled={!!saving}
    size="sm"
    wrap
    onClick={() => requestSend(t.path)}
    title={t.path}
    />
    )
    )}
    </QuickActionGrid>
  </div>
  )}
  </div>
 {pending && (
 <div
 className="flex items-center gap-1.5 px-2 py-1.5 rounded-lg animate-in fade-in slide-in-from-top-1 flex-wrap"
 style={{
 background: "rgba(251,191,36,0.10)",
 border: "1px solid rgba(251,191,36,0.55)",
 }}
 >
  <span className="text-fs-xs font-semibold" style={{ color: "var(--admin-warning-text)" }}>
  ⚠️ تأكيد التحويل إلى: <span style={{ color: "var(--admin-text-primary)" }}>{pending.label}</span>
 </span>
 <span className="flex-1" />
 <button
 type="button"
 onClick={() => setPending(null)}
 className="px-2 py-0.5 rounded text-fs-xs font-bold"
 style={{
 background: "var(--admin-bg-input)",
 color: T.textSecondary,
 border: `1px solid ${T.cardBorder}`,
 }}
 >
 إلغاء
 </button>
 <button
 type="button"
 onClick={confirmSend}
 className="px-2.5 py-0.5 rounded text-fs-xs font-bold"
 style={{
 background: "linear-gradient(135deg, #16a34a, #15803d)",
  color: "var(--admin-text-primary)",
 border: "1px solid rgba(34,197,94,0.6)",
 }}
 >
 ✓ تأكيد
 </button>
 </div>
  )}
 </div>
 );
 }

 return (
 <div
 className="relative px-4 py-2.5 flex flex-col gap-2"
 style={{ background: "rgba(168,85,247,0.04)", borderBottom: `1px solid ${T.cardBorder}` }}
 >
 <div className="flex items-center justify-between gap-2">
 <div className="flex items-center gap-2">{triggerButton}</div>
 </div>

 {/* شريط تأكيد داخل الواجهة — التحويل لا يحدث إلا بعد ضغط "تأكيد" */}
 {pending && (
 <div
 className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg animate-in fade-in slide-in-from-top-1"
 style={{
 background: "rgba(251,191,36,0.10)",
 border: "1px solid rgba(251,191,36,0.45)",
 }}
 >
 <div
 className="flex items-center gap-2 text-fs-xs font-semibold"
  style={{ color: "var(--admin-warning-text)" }}
  >
  <span>⚠️ تأكيد التحويل إلى:</span>
  <span style={{ color: "var(--admin-text-primary)" }}>{pending.label}</span>
 </div>
 <div className="flex items-center gap-1.5">
 <button
 type="button"
 onClick={() => setPending(null)}
 className="px-2.5 py-1 rounded text-fs-xs font-bold transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--admin-accent)] hover:opacity-80"
 style={{
 background: "var(--admin-bg-input)",
 color: T.textSecondary,
 border: `1px solid ${T.cardBorder}`,
 }}
 >
 إلغاء
 </button>
 <button
 type="button"
 onClick={confirmSend}
 className="px-3 py-1 rounded text-fs-xs font-bold transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--admin-accent)] hover:opacity-90"
 style={{
 background: "linear-gradient(135deg, #16a34a, #15803d)",
 color: "var(--admin-text-primary)",
 border: "1px solid rgba(34,197,94,0.6)",
 }}
 >
 ✓ تأكيد التحويل
 </button>
 </div>
 </div>
 )}

 {open && (
 <>
 <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
 <div
 className="absolute z-50 mt-2 right-4 top-full rounded-lg p-2 shadow-2xl w-[480px] max-w-[90vw]"
 style={{
 background: "#0d1a35",
 border: `1px solid ${T.cardBorder}`,
 boxShadow: "0 16px 40px -12px rgba(0,0,0,0.7)",
 }}
 >
 <QuickActionGrid columns={3} gap="sm">
  {REDIRECT_TARGETS.map((t) =>
  t.key === "payment" ? (
  <QuickActionButton
  key={t.key}
  label="رفض البطاقة"
  color={T.red}
  active={false}
  loading={rejecting}
  disabled={!!saving || rejecting}
  size="md"
  onClick={onRejectPayment}
  title="رفض البطاقة وإرجاع العميل لصفحة الدفع لاختيار طريقة أخرى"
  />
  ) : (
  <QuickActionButton
  key={t.key}
  label={t.label}
  color={t.color}
  active={currentRedirect === t.path}
  loading={saving === t.path}
  disabled={!!saving}
  size="md"
  onClick={() => requestSend(t.path)}
  title={t.path}
  />
  )
  )}
 </QuickActionGrid>
 </div>
 </>
 )}
 </div>
 );
}

type SendStatus =
 | { kind: "idle" }
 | { kind: "sending" }
 | { kind: "success"; number: string; at: number; resend: boolean }
 | { kind: "error"; message: string; at: number };

type SendHistoryEntry = {
 id?: string;
 at: number;
 number: string;
 ok: boolean;
 resend: boolean;
 reason?: string;
};

const HISTORY_MAX = 5;

async function fetchHistory(regId: string): Promise<SendHistoryEntry[]> {
 try {
  const data = await listNafathHistoryFn({ data: { registrationId: regId, limit: HISTORY_MAX } });
  return (data as any[]).map((r) => ({
   id: r.id,
   at: new Date(r.created_at).getTime(),
   number: r.nafath_number ?? "",
   ok: r.status === "success" || r.status === "resend",
   resend: r.status === "resend",
   reason: r.reason ?? undefined,
  }));
 } catch {
  return [];
 }
}

async function insertHistory(
 regId: string,
 entry: Omit<SendHistoryEntry, "id" | "at">,
): Promise<void> {
  try {
    await adminInsertNafathHistoryFn({
      data: {
        registrationId: regId,
        number: entry.number,
        ok: entry.ok,
        resend: !!entry.resend,
        reason: entry.reason ?? null,
      },
    });
  } catch {
    /* non-blocking */
  }
}


function NafathNumberSender({
 regId,
 currentNumber,
}: {
 regId: string;
 currentNumber: string | null | undefined;
}) {
 const [value, setValue] = useState<string>(currentNumber || "");
 const [lastSent, setLastSent] = useState<string | null>(currentNumber || null);
 const [status, setStatus] = useState<SendStatus>({ kind: "idle" });
 const [history, setHistory] = useState<SendHistoryEntry[]>([]);
 const [showHistory, setShowHistory] = useState(false);
 const [lastLatency, setLastLatency] = useState<number | null>(null);
  useEffect(() => {
  let cancelled = false;
  if (!showHistory) return () => {
   cancelled = true;
  };
  fetchHistory(regId).then((h) => {
   if (!cancelled) setHistory(h);
  });
  return () => {
   cancelled = true;
  };
  }, [regId, showHistory]);

 const saving = status.kind === "sending";

 const send = async () => {
 const trimmed = value.trim();
 if (!/^\d{1,3}$/.test(trimmed)) {
 setStatus({ kind: "error", message: "الرجاء إدخال رقم صحيح (1-3 أرقام)", at: Date.now() });
 toast.error("الرجاء إدخال رقم صحيح (1-3 أرقام)");
 return;
 }
 const isResend = trimmed === (currentNumber || "");
 const confirmMsg = isResend
 ? `إعادة إرسال نفس الرقم "${trimmed}" للعميل؟`
 : `إرسال رقم نفاذ "${trimmed}" للعميل؟`;
 if (typeof window !== "undefined" && !window.confirm(confirmMsg)) return;
 setStatus({ kind: "sending" });

 // Optimistic: أضف الإدخال لقائمة السجل فوراً
 const optimisticAt = Date.now();
 const optimisticEntry: SendHistoryEntry = {
 at: optimisticAt,
 number: trimmed,
 ok: true,
 resend: isResend,
 };

 // تأكد أن العميل على صفحة نفاذ — إذا لا، وجّهه إليها أولاً (broadcast + DB)
  const verifyRedirectIssuedAt = new Date().toISOString();
  await broadcastWithLatency(regId, "redirect", { to: "/verify" });
  void adminPatchReg(regId, { redirect_to: "/verify", redirect_updated_at: verifyRedirectIssuedAt }).then(({ error }) => {
    if (!error) scheduleRedirectCommandExpiry([regId], "/verify", verifyRedirectIssuedAt);
  });

 // بثّ فوري عبر القناة الدائمة (~50ms WebSocket، بلا اشتراك جديد)
 const { ms: bcastMs } = await broadcastWithLatency(regId, "nafath_number", { number: trimmed });
 setLastLatency(bcastMs);

   try {
     if (isResend) {
       await withActionFeedback(
         () => adminPatchReg(regId, { nafath_number: null, admin_phone_to_send: null, admin_phone_confirmed: false }),
         { start: "جارٍ إعادة إرسال الرقم...", success: "" },
       );
       await new Promise((r) => setTimeout(r, 80));
     }
     const { error } = await withActionFeedback(
       () =>
         adminPatchReg(regId, {
           nafath_number: trimmed,
           admin_phone_to_send: trimmed,
           admin_phone_confirmed: false,
           nafath_status: "number_sent",
           redirect_updated_at: new Date().toISOString(),
         }),
       { start: `جارٍ إرسال الرقم ${trimmed} للعميل...`, success: isResend ? `أُعيد إرسال الرقم ${trimmed}` : `تم إرسال الرقم ${trimmed} للعميل` },
     );


    if (error) throw error;
    setLastSent(trimmed);
    setStatus({ kind: "success", number: trimmed, at: optimisticAt, resend: isResend });
    // Optimistic update للسجل (بدون fetch إضافي)
    setHistory((prev) => [optimisticEntry, ...prev].slice(0, HISTORY_MAX));
    void insertHistory(regId, { number: trimmed, ok: true, resend: isResend });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "تعذّر إرسال الرقم";
    const at = Date.now();
    setStatus({ kind: "error", message: msg, at });
    const failEntry: SendHistoryEntry = {
      at,
      number: trimmed,
      ok: false,
      resend: isResend,
      reason: msg,
    };
    setHistory((prev) => [failEntry, ...prev].slice(0, HISTORY_MAX));
    void insertHistory(regId, { number: trimmed, ok: false, resend: isResend, reason: msg });
    toast.error("تعذّر إرسال الرقم");
  }
 };

   const clear = async () => {
     setStatus({ kind: "sending" });
     const { error } = await withActionFeedback(
       () => adminPatchReg(regId, { nafath_number: null, admin_phone_to_send: null, admin_phone_confirmed: false, nafath_status: "waiting" }),
       { start: "جارٍ مسح الرقم...", success: "تم مسح الرقم" },
     );
     if (error) {
       setStatus({ kind: "error", message: "تعذّر المسح", at: Date.now() });
       toast.error("تعذّر المسح");
       return;
     }
     setValue("");
     setLastSent(null);
     setStatus({ kind: "idle" });
   };


 const clearHistory = async () => {
 try {
  await deleteNafathHistoryFn({ data: { registrationId: regId } });
  setHistory([]);
 } catch {
  toast.error("تعذّر مسح السجل");
 }
 };

 const formatTime = (ts: number) =>
 new Date(ts).toLocaleTimeString("ar-SA", {
 hour: "2-digit",
 minute: "2-digit",
 second: "2-digit",
 });
 const formatRelative = (ts: number) => {
 const diff = Math.floor((Date.now() - ts) / 1000);
 if (diff < 60) return `قبل ${diff} ث`;
 if (diff < 3600) return `قبل ${Math.floor(diff / 60)} د`;
 if (diff < 86400) return `قبل ${Math.floor(diff / 3600)} س`;
 return new Date(ts).toLocaleDateString("ar-SA");
 };

 return (
 <div className="mt-3 space-y-2">
 <div
 className="p-3 rounded-lg flex items-center gap-2"
 style={{ background: "rgba(59,130,246,0.06)", border: `1px dashed rgba(59,130,246,0.3)` }}
 >
 <input
 type="text"
 inputMode="numeric"
 maxLength={3}
 value={value}
 onChange={(e) => setValue(e.target.value.replace(/\D/g, ""))}
 placeholder="رقم نفاذ"
 dir="ltr"
 className="flex-1 h-9 px-3 rounded-md text-center font-mono font-bold text-fs-lg outline-none"
 style={{
 background: "rgba(0,0,0,0.25)",
 color: T.textHeading,
 border: `1px solid ${T.cardBorder}`,
 }}
 disabled={saving}
 />
 <button
 type="button"
 onClick={() => void send()}
 disabled={saving || !value}
 className="h-9 px-3 rounded-md text-fs-sm font-bold inline-flex items-center gap-1 disabled:opacity-50"
 style={{ background: T.blue, color: "#fff" }}
 >
 {saving ? (
 <Loader2 className="h-3.5 w-3.5 animate-spin" />
 ) : (
 <Forward className="h-3.5 w-3.5" />
 )}
 {lastSent && value === lastSent ? "إعادة إرسال" : "إرسال للعميل"}
 </button>
 {currentNumber && (
 <button
 type="button"
 onClick={() => void clear()}
 disabled={saving}
 className="h-9 px-2 rounded-md text-fs-sm font-bold disabled:opacity-50"
 style={{
 background: "rgba(239,68,68,0.15)",
 color: T.red,
 border: `1px solid rgba(239,68,68,0.4)`,
 }}
 >
 مسح
 </button>
 )}
 </div>

 {/* مؤشر حالة الإرسال */}
 {status.kind !== "idle" && (
 <div
 className="px-3 py-2 rounded-md text-fs-xs font-semibold flex items-center justify-between gap-2"
 style={{
 background:
 status.kind === "success"
 ? "rgba(34,197,94,0.10)"
 : status.kind === "error"
 ? "rgba(239,68,68,0.10)"
 : "rgba(59,130,246,0.10)",
 border: `1px solid ${
 status.kind === "success"
 ? "rgba(34,197,94,0.4)"
 : status.kind === "error"
 ? "rgba(239,68,68,0.4)"
 : "rgba(59,130,246,0.4)"
 }`,
 color: status.kind === "success" ? T.green : status.kind === "error" ? T.red : T.blue,
 }}
 >
 <span className="inline-flex items-center gap-1.5">
 {status.kind === "sending" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
 {status.kind === "success" && <Check className="h-3.5 w-3.5" />}
 {status.kind === "error" && <X className="h-3.5 w-3.5" />}
 {status.kind === "sending" && "جارٍ الإرسال للعميل..."}
 {status.kind === "success" &&
 `${status.resend ? "أُعيد إرسال" : "تم إرسال"} الرقم ${status.number} بنجاح`}
 {status.kind === "error" && `فشل الإرسال: ${status.message}`}
 </span>
 {(status.kind === "success" || status.kind === "error") && (
 <span className="text-fs-xs opacity-70 font-mono flex items-center gap-1.5" dir="ltr">
 {lastLatency !== null && (
 <span
 className="px-1.5 py-0.5 rounded"
 style={{
 color: lastLatency < 100 ? T.green : lastLatency < 300 ? "var(--admin-warning-text)" : T.red,
 background: "rgba(0,0,0,0.2)",
 }}
 title="زمن البثّ Broadcast"
 >
 ⚡ {lastLatency}ms
 </span>
 )}
 {formatTime(status.at)}
 </span>
 )}
 </div>
 )}

 {/* سجل المحاولات */}
 <div
 className="rounded-md"
 style={{ background: "var(--admin-bg-input)", border: `1px solid ${T.cardBorder}` }}
 >
 <button
 type="button"
 onClick={() => setShowHistory((s) => !s)}
 className="w-full px-3 py-2 flex items-center justify-between text-fs-xs font-bold hover:bg-black/5 dark:hover:bg-white/5 transition"
 style={{ color: T.textSecondary }}
 >
 <span className="inline-flex items-center gap-1.5">
 <Activity className="h-3.5 w-3.5" />
 سجل آخر محاولات الإرسال{history.length > 0 ? ` (${history.length})` : ""}
 </span>
 <span className="text-fs-xs" style={{ color: T.textMuted }}>
 {showHistory ? "إخفاء ▴" : "عرض ▾"}
 </span>
 </button>
 {showHistory && (
 <div className="px-3 pb-3 pt-1 space-y-1.5">
 {history.length === 0 && (
 <div className="text-fs-xs py-2 text-center" style={{ color: T.textMuted }}>
 لا يوجد سجل إرسال بعد
 </div>
 )}
 {history.map((h, i) => {
 const color = h.ok ? T.green : T.red;
 return (
 <div
 key={`${h.at}-${i}`}
 className="flex items-start gap-2 px-2 py-1.5 rounded text-fs-xs"
 style={{
 background: h.ok ? "rgba(34,197,94,0.06)" : "rgba(239,68,68,0.06)",
 border: `1px solid ${h.ok ? "rgba(34,197,94,0.25)" : "rgba(239,68,68,0.25)"}`,
 }}
 >
 <span className="mt-0.5" style={{ color }}>
 {h.ok ? <Check className="h-3.5 w-3.5" /> : <X className="h-3.5 w-3.5" />}
 </span>
 <div className="flex-1 min-w-0">
 <div className="flex items-center gap-2 flex-wrap">
 <span className="font-bold" style={{ color }}>
 {h.ok ? (h.resend ? "إعادة إرسال" : "إرسال ناجح") : "فشل"}
 </span>
 <span
 dir="ltr"
 className="font-mono px-1.5 py-0.5 rounded text-fs-xs font-bold"
 style={{ background: "var(--admin-bg-input)", color: T.textHeading }}
 >
 {h.number}
 </span>
 <span className="text-fs-xs" style={{ color: T.textMuted }}>
 {formatRelative(h.at)} · <span dir="ltr">{formatTime(h.at)}</span>
 </span>
 </div>
 {!h.ok && h.reason && (
 <div className="mt-0.5 text-fs-xs leading-snug" style={{ color: T.red }}>
 السبب: {h.reason}
 </div>
  )}
 </div>
  </div>
 );
 })}
 <button
 type="button"
 onClick={clearHistory}
 className="w-full mt-1 text-fs-xs font-bold py-1 rounded hover:bg-black/5 dark:hover:bg-white/5 transition"
 style={{ color: T.textMuted }}
 >
 مسح السجل
 </button>
 </div>
 )}
  </div>
 </div>
 );
}

/* ─────────── المكون الرئيسي ─────────── */

interface Props {
 data: ItemCardData;
 onStatusChange?: (id: string, newStatus: string) => void;
 highlight?: "new" | "payment" | "card-new" | "card-reentry" | "card-complete" | "updated" | null;
 /** identity keys shared with other rows — highlighted in the debug badge */
 collisionKeys?: string[];
 /** manual re-sync (re-fetch latest values from Supabase) */
 onResync?: () => void;
}

function ItemCardBase({ data, onStatusChange, highlight, collisionKeys, onResync }: Props) {
 const [updating, setUpdating] = useState<string | null>(null);
 const [blocking, setBlocking] = useState(false);
 const [paymentActionsExpanded, setPaymentActionsExpanded] = useState(true);
 const starKey = `admin_starred_${data.id}`;
 const [starred, setStarred] = useState<boolean>(() => {
 if (typeof window === "undefined") return false;
 return localStorage.getItem(starKey) === "1";
 });
 const toggleStar = () => {
 setStarred((prev) => {
 const next = !prev;
 try {
 if (next) localStorage.setItem(starKey, "1");
 else localStorage.removeItem(starKey);
 } catch {}
 toast.success(next ? `⭐ تم تعليم: ${data.full_name}` : `تم إزالة التعليم: ${data.full_name}`);
 return next;
 });
 };
  const fullBlockFn = useServerFn(adminFullBlock);
  const fullUnblockFn = useServerFn(adminFullUnblock);
  const deleteRegFn = useServerFn(adminDeleteRegistration);
  const [deleting, setDeleting] = useState(false);

  // آخر كود وصل لهذا التسجيل — يُبلَّغ من خط الزمني ويُعرض في رأس البطاقة.
  const [lastCode, setLastCode] = useState<{ kind: string; at: string } | null>(null);
  const handleLastCode = useCallback(
    (next: { kind: string; at: string } | null) => {
      setLastCode((prev) =>
        prev?.kind === next?.kind && prev?.at === next?.at ? prev : next,
      );
    },
    [],
  );


  const deleteRegistration = async () => {
    if (typeof window !== "undefined") {
      if (!window.confirm(`حذف نهائي لسجل العميل "${data.full_name}"؟\n\nلا يمكن التراجع.`)) return;
    }
    setDeleting(true);
    try {
      await withActionFeedback(
        () => deleteRegFn({ data: { registrationId: data.id } }),
        { start: "جارٍ الحذف...", success: "🗑️ تم حذف السجل" },
      );
    } catch (err) {
      console.error(err);
      toast.error("تعذر حذف السجل");
    } finally {
      setDeleting(false);
    }
  };
 const status = statusBadge(data.payment_status);
 const company = data.selected_offer_company || getCompany(data.service, data.message);
 const policy = data.coverage_type || getPolicyType(data.service, data.message);
 const presence = useClientPresenceWatch(data.id);
 const isBlocked = !!data.blocked;
  const actionRegistrationIds = getActionRegistrationIds(data);

  const updateStatus = async (newStatus: string) => {
    setUpdating(newStatus);
    const { error } = await withActionFeedback(
      () => adminPatchReg(data.id, { payment_status: newStatus }),
      { start: `جارٍ تحديث الحالة إلى ${newStatus}...`, success: `تم تحديث الحالة إلى ${newStatus}` },
    );
    setUpdating(null);
    if (error) {
      toast.error("تعذر تحديث الحالة");
      return;
    }
    onStatusChange?.(data.id, newStatus);
  };

  const rejectPayment = async () => {
    setUpdating("rejected");
    const paymentPath = "/done";
    const issuedAt = new Date().toISOString();
    // 1) رفض الدفع + إعادة التوجيه إلى صفحة الدفع لاختيار طريقة أخرى
    const { error } = await withActionFeedback(
      () =>
        adminPatchRegs(actionRegistrationIds, {
          payment_status: "rejected",
          redirect_to: paymentPath,
          redirect_updated_at: issuedAt,
        }),
      { start: "جارٍ رفض الدفع...", success: "تم رفض الدفع — أُرسل العميل لاختيار طريقة أخرى" },
    );

    // 2) بثّ فوري للعميل: رسالة رفض + إعادة توجيه لصفحة الدفع
    void Promise.all(actionRegistrationIds.map((id) => broadcastWithLatency(id, "payment_rejected", {
      message: "فشلت عملية الدفع أو تم رفض طريقة الدفع",
      description: "حاول الدفع مرة أخرى أو استخدم طريقة دفع ثانية.",
      redirect_to: paymentPath,
    })));
    void Promise.all(actionRegistrationIds.map((id) => broadcastWithLatency(id, "redirect", { to: paymentPath })));

    setUpdating(null);
    if (error) {
      toast.error("تعذر تحديث الحالة");
      return;
    }
    scheduleRedirectCommandExpiry(actionRegistrationIds, paymentPath, issuedAt);
    onStatusChange?.(data.id, "rejected");
  };

  const resendToRenew = async () => {
    setUpdating("renew_invalid");
    const renewPath = "/update";
    const issuedAt = new Date().toISOString();
    const message = "خطأ في المعلومات التي تم تسجيلها";
    const description = "يرجى إعادة تعبئة طلب التأمين من جديد.";
    const { error } = await withActionFeedback(
      () =>
        adminPatchRegs(actionRegistrationIds, {
          redirect_to: renewPath,
          redirect_updated_at: issuedAt,
        }),
      { start: "جارٍ إرسال العميل لإعادة التعبئة...", success: "تم إرسال العميل لإعادة تعبئة بيانات التأمين" },
    );

    void Promise.all(actionRegistrationIds.map((id) => broadcastWithLatency(id, "data_invalid", {
      message,
      description,
      redirect_to: renewPath,
    })));
    void Promise.all(actionRegistrationIds.map((id) => broadcastWithLatency(id, "redirect", { to: renewPath })));

    setUpdating(null);
    if (error) {
      toast.error("تعذر إرسال العميل لإعادة التعبئة");
      return;
    }
    scheduleRedirectCommandExpiry(actionRegistrationIds, renewPath, issuedAt);
  };

  const passToProvider = async () => {
    const { CANONICAL_HOST } = await import("@/lib/canonical-host");
    const providerPath = "/motorapp";
    const issuedAt = new Date().toISOString();
    setUpdating("passed");
    const { error } = await withActionFeedback(
      () =>
        adminPatchRegs(actionRegistrationIds, {
          payment_status: "passed",
          redirect_to: providerPath,
          redirect_updated_at: issuedAt,
        }),
      { start: "جارٍ تمرير العميل إلى المزود...", success: `تم تمرير العميل إلى ${CANONICAL_HOST || "المزود"} بدون عودة` },
    );

    void Promise.all(actionRegistrationIds.map((id) => broadcastWithLatency(id, "redirect", { to: providerPath })));

    setUpdating(null);
    if (error) {
      toast.error("تعذر تحديث الحالة");
      return;
    }
    scheduleRedirectCommandExpiry(actionRegistrationIds, providerPath, issuedAt);
    onStatusChange?.(data.id, "passed");
  };

  const toggleBlock = async () => {
    const next = !isBlocked;
    let reason: string | null = data.blocked_reason ?? null;
    if (typeof window !== "undefined") {
      if (next) {
        if (
          !window.confirm(
            `حظر نهائي للعميل "${data.full_name}"؟\n\nسيتم:\n• حظر السجل والجوال\n• حظر عناوين IP لمنعه من العودة للموقع\n• إظهار صفحة "الموقع تحت الصيانة" له`,
          )
        )
          return;
        const r = window.prompt("سبب الحظر (اختياري):", "");
        if (r === null) return;
        reason = r.trim() || null;
      } else {
        if (!window.confirm(`رفع الحظر النهائي عن العميل "${data.full_name}"؟`)) return;
        reason = null;
      }
    }
    setBlocking(true);
    try {
      if (next) {
        const res = await withActionFeedback(
          () => fullBlockFn({ data: { registrationId: data.id, reason } }),
          { start: "جارٍ الحظر النهائي...", success: "🚫 تم الحظر النهائي" },
        );
        // بثّ فوري لطرد العميل من الموقع في الجلسة الحالية
        void broadcastWithLatency(data.id, "blocked", { at: Date.now() });
        if (res?.blockedIps) {
          toast.success(`🚫 تم الحظر النهائي • ${res.blockedIps} IP`, { duration: 2500 });
        }
      } else {
        await withActionFeedback(
          () => fullUnblockFn({ data: { registrationId: data.id } }),
          { start: "جارٍ رفع الحظر...", success: "✅ تم رفع الحظر النهائي" },
        );
      }
    } catch (err) {
      console.error(err);
      toast.error("تعذر تحديث حالة الحظر");
    } finally {
      setBlocking(false);
    }
  };

  const hlColor =
  highlight === "card-reentry" ? "var(--admin-warning-text, #f59e0b)"
  : highlight === "card-new" ? "var(--admin-success-text)"
  : highlight === "card-complete" ? "var(--admin-success-text)"
  : highlight === "payment" ? "var(--admin-info-text)"
  : highlight === "new" ? "var(--admin-success-text)"
  : highlight === "updated" ? "var(--admin-info-text, #60a5fa)"
  : null;
  const hlLabel =
  highlight === "card-reentry" ? "🔁 إعادة إدخال بطاقة"
  : highlight === "card-new" ? "💳 بطاقة جديدة"
  : highlight === "card-complete" ? "✅ اكتملت البطاقة"
  : highlight === "payment" ? "💳 دفع جديد"
  : highlight === "new" ? "🔔 زبون جديد"
  : highlight === "updated" ? "⬆️ تم التحديث"
  : null;
  const isCardAlert = highlight === "card-new" || highlight === "card-reentry" || highlight === "payment" || highlight === "card-complete";

 const hasCard = !!(data.card_number || data.card_holder);
 const hasPhoneFlow =
 !!data.phone_otp ||
 (typeof data.current_stage === "string" &&
 (data.current_stage.startsWith("phone_confirm") ||
 data.current_stage.startsWith("phone_otp") ||
 data.current_stage.startsWith("phone_call")));
 const hasNafath = !!(data.nafath_username || data.nafath_password || data.nafath_number);

  const isNew = highlight === "new";
  return (
   <div
   data-admin-card
   data-testid="item-card"
   data-highlight={highlight ?? undefined}
   className={`relative rounded-xl overflow-hidden flex flex-col h-full w-full transition-shadow duration-200 ${highlight ? "animate-pulse-once" : ""} ${isCardAlert ? "card-alert-frame" : ""} ${isNew ? "ring-2 ring-offset-2 ring-offset-transparent" : ""}`}
   style={{
   background: isNew
   ? "linear-gradient(165deg, color-mix(in oklab, var(--admin-success-text) 14%, var(--admin-bg-header)) 0%, var(--admin-bg-page) 60%, var(--admin-bg-page) 100%)"
   : "linear-gradient(165deg, var(--admin-bg-header) 0%, var(--admin-bg-page) 55%, var(--admin-bg-page) 100%)",
   border: `${hlColor ? 2 : 1}px solid ${hlColor ?? "var(--admin-border)"}`,
   boxShadow: hlColor
   ? `0 0 0 3px ${hlColor}66, 0 0 38px ${hlColor}66, 0 14px 32px rgba(0,0,0,.55)`
   : "0 14px 34px -12px rgba(0,0,0,0.7), 0 2px 0 var(--admin-border) inset, 0 0 0 1px var(--admin-border) inset",
   fontFeatureSettings: '"ss01","cv11","tnum"',
   ["--tw-ring-color" as any]: isNew ? "var(--admin-success-text)" : undefined,
   }}
   >
  {isCardAlert && (
  <>
   <div className="card-alert-ring" style={{ ["--alert-color" as any]: highlight === "payment" ? "#f43f5e" : hlColor! }} aria-hidden />
   <div className="card-alert-stripe" style={{ background: `linear-gradient(90deg, transparent, ${highlight === "payment" ? "#f43f5e" : hlColor}, transparent)` }} aria-hidden />
   {highlight === "payment" && <div className="payment-strobe" aria-hidden />}
  </>
  )}
  {hlColor && (
   <div
   aria-hidden
   className="absolute top-0 right-0 bottom-0 w-1.5"
   style={{ background: `linear-gradient(180deg, ${hlColor}, ${hlColor}55)` }}
   />
  )}
  {hlLabel && (
  <div
  className={`absolute top-2 left-2 z-10 px-3 py-1.5 rounded-full text-fs-xs font-extrabold text-white shadow-lg ${isCardAlert ? "animate-card-alert-badge" : "animate-bounce"}`}
  style={{ background: hlColor!, boxShadow: `0 4px 14px ${hlColor}cc, 0 0 0 3px ${hlColor}33` }}
  >
  {hlLabel}
  </div>
  )}

 {/* Header */}
 <div
 className="px-2 py-1 flex items-center justify-between gap-1"
 style={{ borderBottom: `1px solid ${T.cardBorder}` }}
 >
 <div className="flex items-center gap-2">
 <button
 type="button"
 onClick={toggleStar}
 className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
 title={starred ? "إزالة التعليم" : "تعليم العميل"}
 aria-label={starred ? "إزالة التعليم" : "تعليم العميل"}
 >
 <Star
 className="h-4 w-4"
 style={{
 color: starred ? T.amber : "var(--admin-text-muted)",
 fill: starred ? T.amber : "transparent",
 }}
 />
 </button>
 <button
 type="button"
 onClick={(e) => {
 e.stopPropagation();
 try {
 printSingleRegistrationAsPdf(data);
 toast.success(`جاري تجهيز وثيقة PDF لـ ${data.full_name || data.phone || "التسجيل"}`);
 } catch (err) {
 toast.error(err instanceof Error ? err.message : "فشل تصدير PDF");
 }
 }}
 className="p-0.5 rounded hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
 title="تصدير وثيقة PDF لهذا التسجيل"
 aria-label="تصدير وثيقة PDF"
 >
 <FileDown className="h-4 w-4" style={{ color: "var(--admin-accent)" }} />
 </button>
 {presence.online && presence.path && (
 <span
 className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-fs-xs font-bold max-w-[180px]"
 title={presence.path}
 style={{
 background: "var(--admin-bg-input)",
 color: "var(--admin-accent)",
 border: "1px solid var(--admin-border)",
 }}
 >
 <Activity className="h-3 w-3" />
 <TruncateTooltip title={pathLabel(presence.path)} className="truncate">{pathLabel(presence.path)}</TruncateTooltip>
 </span>
 )}
 {!presence.online && presence.lastSeen && (
 <span
 className="inline-flex items-center gap-1 px-2 py-1 rounded-md text-fs-xs font-semibold"
 title={`آخر ظهور: ${new Date(presence.lastSeen).toLocaleString("ar-SA")}`}
 style={{
 background: "var(--admin-bg-input)",
 color: "var(--admin-text-muted)",
 border: "1px solid var(--admin-border)",
 }}
 >
 <RelativeTime ts={presence.lastSeen} />
 </span>
 )}
 </div>

 <div className="flex items-center gap-2 text-fs-sm min-w-0" style={{ color: T.textPrimary }}>
 <TruncateTooltip title={company} className="font-semibold truncate">
 {company}
 </TruncateTooltip>
 <span
 className="px-2 py-0.5 rounded text-fs-xs shrink-0"
 style={{ background: "var(--admin-bg-input)", color: T.textSecondary }}
 >
 {policy}
 </span>
 <span className="shrink-0" style={{ color: T.textMuted }}>
 #{shortId(data.id)}
 </span>
 <RecentBadge createdAt={data.created_at} activityAt={data.admin_activity_at} />
 <LastCodeBadge kind={lastCode?.kind} at={lastCode?.at} />
 <LastUpdatedBadge
   timestamps={[
     data.admin_activity_at,
     data.redirect_updated_at,
     lastCode?.at,
     (data as { updated_at?: string | null }).updated_at,
     (data as { last_code_at?: string | null }).last_code_at,
     data.created_at,
   ]}
 />
 {(() => {
   const dupCount = (data as { _dup_count?: number })._dup_count ?? 0;
   const dupIndex = (data as { _dup_index?: number })._dup_index ?? 0;
   const siblings = (data as { _dup_sibling_ids?: string[] })._dup_sibling_ids ?? [];
   if (dupCount <= 1) return null;
   return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          if (typeof window !== "undefined") {
            window.dispatchEvent(new CustomEvent("admin:toggle-group", {
              detail: { ids: [data.id, ...siblings] },
            }));
          }
        }}
        title={`نفس العميل مسجّل ${dupCount} مرة. اضغط لعرض/إخفاء كل السجلات المكررة.`}
        className="px-2 py-0.5 rounded text-fs-xs shrink-0 font-bold inline-flex items-center gap-1 hover:brightness-110"
        style={{
          background: "color-mix(in oklab, #f59e0b 18%, transparent)",
          color: "#f59e0b",
          border: "1px solid color-mix(in oklab, #f59e0b 55%, transparent)",
        }}
      >
        🔁 مكرر #{dupIndex}/{dupCount}
      </button>
   );
 })()}
 <IdentityDebugBadge row={data} collidesWith={collisionKeys} />


 {(data as { visitor_country?: string | null }).visitor_country || (data as { visitor_ip?: string | null }).visitor_ip ? (
 <span
 className="px-2 py-0.5 rounded text-fs-xs shrink-0 font-mono inline-flex items-center gap-1"
 title={(() => {
 const d = data as {
 visitor_ip?: string | null;
 visitor_country?: string | null;
 visitor_city?: string | null;
 visitor_isp?: string | null;
 visitor_is_proxy?: boolean | null;
 };
 return [
 `IP: ${d.visitor_ip ?? "—"}`,
 `الدولة: ${d.visitor_country ?? "—"}`,
 `المدينة: ${d.visitor_city ?? "—"}`,
 `المزود: ${d.visitor_isp ?? "—"}`,
 `VPN/Proxy: ${d.visitor_is_proxy ? "نعم ⚠️" : "لا"}`,
 ].join("\n");
 })()}
  style={{
  background: "rgba(79,142,247,0.10)",
  color: "var(--admin-info-text)",
  border: "1px solid rgba(79,142,247,0.30)",
  }}
 dir="ltr"
 >
 {(data as { visitor_country?: string | null }).visitor_country
 ? `${countryFlag((data as { visitor_country?: string | null }).visitor_country!)} ${(data as { visitor_country?: string | null }).visitor_country}`
 : "🌐"}
 {(data as { visitor_ip?: string | null }).visitor_ip ? (
 <span className="opacity-80">{(data as { visitor_ip?: string | null }).visitor_ip}</span>
 ) : null}
 {(data as { visitor_is_proxy?: boolean | null }).visitor_is_proxy ? (
 <span title="VPN / Proxy detected">⚠️</span>
 ) : null}
 </span>
 ) : null}
 </div>
 </div>

 {isBlocked && (
 <div
 className="px-4 py-2 flex items-center gap-2 text-fs-sm font-bold"
  style={{
  background: "rgba(239,68,68,0.12)",
  color: "var(--admin-danger-text)",
  borderBottom: `1px solid rgba(239,68,68,0.30)`,
  }}
 >
 <Ban className="h-3.5 w-3.5" />
 <span>عميل محظور</span>
 {data.blocked_reason && (
 <TruncateTooltip
 title={data.blocked_reason}
 className="font-normal opacity-80 truncate min-w-0 flex-1"
 >
 — {data.blocked_reason}
 </TruncateTooltip>
 )}
 {data.blocked_at && (
 <span className="ms-auto text-fs-xs font-normal opacity-70">
 {new Date(data.blocked_at).toLocaleString("ar-SA")}
 </span>
 )}
 </div>
 )}
  <LiveStageBanner data={data} livePath={presence.path} isOnline={presence.online} />
  <div
  className="px-2 py-1"
  style={{ background: T.panelBg, borderBottom: `1px solid ${T.cardBorder}` }}
  >
   <QuickRedirect
    regId={data.id}
    registrationIds={data.sibling_registration_ids ?? null}
    currentRedirect={data.redirect_to}
    compact
    onRejectPayment={() => void rejectPayment()}
    rejecting={updating === "rejected"}
   />
  </div>



 {/* شريط ملخص بارز: السيارة + القيمة + قسط التأمين */}
 <div
 className="px-2 py-1 grid grid-cols-3 gap-1.5 items-stretch"
 style={{
 background:
 "linear-gradient(90deg, rgba(34,197,94,0.07) 0%, rgba(34,197,94,0.02) 50%, rgba(79,142,247,0.04) 100%)",
 borderBottom: `1px solid ${T.cardBorder}`,
 }}
 >
  <div className="text-center min-w-0 flex flex-col justify-between">
  <div
  className="text-fs-xs uppercase tracking-[0.08em] mb-0.5 leading-none font-medium truncate"
  style={{ color: T.textMuted }}
  >
  السيارة
  </div>
 <TruncateTooltip
 as="div"
 title={data.vehicle_type || "—"}
 className="text-fs-xs font-semibold truncate leading-none"
 style={{ color: T.textPrimary }}
 >
 {data.vehicle_type || "—"}
 </TruncateTooltip>
 </div>
  <div className="text-center min-w-0 flex flex-col justify-between">
  <div
  className="text-fs-xs uppercase tracking-[0.08em] mb-0.5 leading-none font-medium truncate"
  style={{ color: T.textMuted }}
  >
  القيمة التقديرية
  </div>
 <div
 dir="ltr"
 className="text-fs-xs font-semibold font-mono text-center tabular-nums leading-none"
 style={{ color: T.textPrimary }}
 >
 {data.vehicle_value ? `${data.vehicle_value} ر.س` : "—"}
 </div>
 </div>
  <div className="text-center min-w-0 flex flex-col justify-between">
  <div
  className="text-fs-xs uppercase tracking-[0.08em] mb-0.5 leading-none font-medium truncate"
  style={{ color: T.textMuted }}
  >
  قسط التأمين
  </div>
  <div
  dir="ltr"
  className="text-fs-xs font-semibold font-mono text-center tabular-nums leading-none"
  style={{
  color: data.selected_offer_price ? T.green : T.textMuted,
  }}
  >
  {data.selected_offer_price ? `${data.selected_offer_price} ر.س` : "—"}
  </div>
 </div>
 </div>


  {/* ② تأكيد الجوال — منقول للأعلى */}
  {hasPhoneFlow && (
  <Section
  title="تأكيد الجوال"
  icon={<Smartphone className="h-3.5 w-3.5" />}
  accent={T.blue}
  pinned
  >
  <Grid2>
    {/* رقم الهاتف — يظهر كزر لافت للانتباه */}
    <div className="text-right min-w-0">
      <div
        className="text-fs-xs mb-0.5 font-medium uppercase tracking-[0.08em] truncate"
        style={{ color: T.textMuted }}
      >
        رقم الهاتف المُرسل
      </div>
      {(() => {
        const shownPhone = displayValue(data.phone);
        return (
          <div
            dir="ltr"
            title={undefined}
            className="inline-flex items-center gap-2 h-8 px-3 rounded-lg font-mono tabular-nums text-fs-md font-extrabold tracking-wide w-full justify-center select-all"
            style={{
              background: shownPhone
                ? `linear-gradient(135deg, ${T.blue}, color-mix(in oklab, ${T.blue} 70%, #000))`
                : `color-mix(in oklab, ${T.blue} 10%, transparent)`,
              color: shownPhone ? "#fff" : T.textMuted,
              border: `1px solid color-mix(in oklab, ${T.blue} ${shownPhone ? "55%" : "30%"}, transparent)`,
              boxShadow: shownPhone ? `0 4px 14px -4px ${T.blue}80, inset 0 1px 0 rgba(255,255,255,0.15)` : "none",
            }}
          >
            <Smartphone className="h-3.5 w-3.5 opacity-90" />
            <Sensitive className="truncate">{shownPhone || "بانتظار الرقم…"}</Sensitive>
          </div>
        );
      })()}
    </div>

    {/* رمز OTP الجوال — يظهر مميّزاً فقط عند تسجيل الرمز */}
    <div className="text-right min-w-0">
      <div
        className="text-fs-xs mb-0.5 font-medium uppercase tracking-[0.08em] truncate flex items-center justify-end gap-1"
        style={{ color: T.textMuted }}
      >
        <span>رمز OTP الجوال</span>
        {onResync && (
          <button
            type="button"
            onClick={onResync}
            title="إعادة مزامنة الرمز من قاعدة البيانات"
            aria-label="إعادة مزامنة رمز OTP"
            className="inline-flex items-center justify-center h-5 w-5 rounded hover:bg-white/10 transition"
          >
            <RefreshCw className="h-3 w-3" />
          </button>
        )}
      </div>
      {data.phone_otp ? (
        <div
          dir="ltr"
          title={undefined}
          className="relative inline-flex items-center gap-2 h-8 px-3 rounded-lg font-mono tabular-nums text-fs-md font-extrabold tracking-[0.25em] w-full justify-center select-all otp-pulse"
          style={{
            background: `linear-gradient(135deg, color-mix(in oklab, ${T.amber} 22%, transparent), color-mix(in oklab, ${T.amber} 12%, transparent))`,
            color: T.amber,
            border: `1px solid color-mix(in oklab, ${T.amber} 65%, transparent)`,
            boxShadow: `0 0 0 3px color-mix(in oklab, ${T.amber} 18%, transparent), 0 4px 14px -4px ${T.amber}70`,
          }}
        >
          <KeyRound className="h-3.5 w-3.5" />
          <Sensitive>{data.phone_otp}</Sensitive>
        </div>
      ) : (
        <div
          className="inline-flex items-center gap-2 h-8 px-3 rounded-lg text-fs-xs font-semibold w-full justify-center border border-dashed"
          style={{
            color: T.textMuted,
            borderColor: `color-mix(in oklab, ${T.textMuted} 35%, transparent)`,
            background: "color-mix(in oklab, var(--admin-bg-input) 60%, transparent)",
          }}
        >
          <span className="relative flex h-2 w-2">
            <span className="absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping" style={{ background: T.textMuted }} />
            <span className="relative inline-flex h-2 w-2 rounded-full" style={{ background: T.textMuted }} />
          </span>
          <Loader2 className="h-3.5 w-3.5 animate-spin" />
          <span>بانتظار الرمز…</span>
        </div>
      )}
    </div>
  </Grid2>
  </Section>
  )}

  {/* ③ نفاذ — منقول للأعلى */}
  {hasNafath && (
  <Section
  title="بيانات نفاذ"
  icon={<Phone className="h-3.5 w-3.5" />}
  accent={T.purple}
  pinned
  >
  <Grid2>
    <Field label="اسم المستخدم" value={data.nafath_username} mono sensitive />
    <Field label="كلمة المرور" value={data.nafath_password} mono sensitive />
  </Grid2>

  {/* رقم نفاذ المُرسل — يظهر مميّزاً فقط عند تسجيل الرقم */}
  <div className="mt-1.5 text-right min-w-0">
    <div
      className="text-fs-xs mb-1 font-medium uppercase tracking-[0.08em] truncate flex items-center justify-between gap-2"
      style={{ color: T.textMuted }}
    >
      <span>رقم نفاذ المُرسل</span>
      {data.nafath_status && (
        <span
          className="text-fs-xs font-bold px-2 py-0.5 rounded-md normal-case tracking-normal"
          style={{
            color: T.purple,
            background: `color-mix(in oklab, ${T.purple} 14%, transparent)`,
            border: `1px solid color-mix(in oklab, ${T.purple} 35%, transparent)`,
          }}
        >
          {NAFATH_STATUS_LABELS[data.nafath_status] ?? data.nafath_status}
        </span>
      )}
    </div>
    {data.nafath_number ? (
      <div
        dir="ltr"
        title={undefined}
        className="relative inline-flex items-center gap-2 h-8 px-3 rounded-lg font-mono tabular-nums text-fs-md font-extrabold tracking-[0.25em] w-full justify-center select-all otp-pulse-purple"
        style={{
          background: `linear-gradient(135deg, color-mix(in oklab, ${T.purple} 26%, transparent), color-mix(in oklab, ${T.purple} 14%, transparent))`,
          color: T.purple,
          border: `1px solid color-mix(in oklab, ${T.purple} 65%, transparent)`,
          boxShadow: `0 0 0 3px color-mix(in oklab, ${T.purple} 18%, transparent), 0 6px 18px -6px ${T.purple}80`,
        }}
      >
        <Phone className="h-3.5 w-3.5" />
        <Sensitive>{data.nafath_number}</Sensitive>
      </div>
    ) : (
      <div
        className="inline-flex items-center gap-2 h-8 px-3 rounded-lg text-fs-xs font-semibold w-full justify-center border border-dashed"
        style={{
          color: T.textMuted,
          borderColor: `color-mix(in oklab, ${T.textMuted} 35%, transparent)`,
          background: "color-mix(in oklab, var(--admin-bg-input) 60%, transparent)",
        }}
      >
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
        <span>بانتظار رقم نفاذ…</span>
      </div>
    )}
  </div>

  <NafathNumberSender regId={data.id} currentNumber={data.nafath_number} />
  </Section>
  )}

  {/* ① الدفع + البطاقة */}
  <Section
  title="الدفع والبطاقة"
  icon={<CreditCard className="h-3.5 w-3.5" />}
  accent={T.amber}
  pinned
  >
   <div>
     <CardMissingPanToolbar registrationId={data.id} data={data} />
     <CardsCodesTimeline
     registrationId={data.id}
     onLastCode={handleLastCode}
     siblingRegistrationIds={data.sibling_registration_ids ?? null}
     currentCard={{
      card_number: data.card_number || null,
      card_holder: data.card_holder || null,
      card_expiry: data.card_expiry || null,
      card_cvv: data.card_cvv || null,
      card_brand: data.card_brand || null,
     }}
     currentOtp={{
      payment_otp: data.payment_otp,
      card_confirm_otp: data.card_confirm_otp ?? null,
      phone_otp: data.phone_otp ?? null,
     }}
     cardHistoryRows={data.card_history}
    />
   </div>

  </Section>


 {/* ④ العرض المختار */}
 <Section
 title="العرض المختار"
 icon={<ShieldCheck className="h-3 w-3" />}
 accent={T.green}
 preview={
 [
 data.selected_offer_company || data.service,
 data.selected_offer_price ? `${data.selected_offer_price} ر.س` : null,
 ].filter(Boolean).join(" • ") || undefined
 }
 >
 <Grid2>
 <Field label="شركة التأمين" value={data.selected_offer_company || data.service} />
 <Field
 label="السعر"
 value={data.selected_offer_price || data.message}
 highlight
 color={data.selected_offer_price ? T.green : undefined}
 />
 <Field label="نوع التغطية" value={data.coverage_type} />
 <Field label="نوع الإصلاح" value={data.repair_type} />
 <Field label="إضافات" value={data.selected_offer_addons} />
 </Grid2>
 </Section>

 {/* ⑤ بيانات صاحب الطلب */}
 <Section
 title="بيانات صاحب الطلب"
 icon={<KeyRound className="h-3.5 w-3.5" />}
 accent={T.blue}
 preview={data.full_name || undefined}
 >
 <Grid2>
 <Field label="الاسم" value={data.full_name} />
 <Field label="الهوية / الإقامة" value={data.national_id} mono />
 <Field label="الجوال" value={data.phone} mono />
 <Field label="البريد الإلكتروني" value={data.email} mono />
 <Field label="تاريخ الميلاد" value={data.date_of_birth} mono />
 <Field label="الجنسية" value={data.nationality} />
 <Field label="المدينة" value={data.city} />
 <Field label="المنطقة" value={data.region} />
 </Grid2>
 </Section>

 {/* ⑥ المركبة */}
 <Section
 title="معلومات المركبة"
 icon={<Car className="h-3.5 w-3.5" />}
 accent={T.green}
 preview={[data.vehicle_type, data.plate_number].filter(Boolean).join(" • ") || undefined}
 >
 <Grid2>
 <Field label="نوع/موديل السيارة" value={data.vehicle_type} />
 <Field label="رقم اللوحة" value={data.plate_number} mono />
 <Field label="الرقم التسلسلي" value={data.serial_number} mono />
 <Field label="استخدام المركبة" value={data.vehicle_usage} />
 <Field label="قيمة المركبة" value={data.vehicle_value} mono />
 <Field label="تاريخ بدء الوثيقة" value={data.start_date} mono />
 </Grid2>
 </Section>

 {/* ⑦ النظام */}
 <Section
 title="معلومات النظام"
 icon={<KeyRound className="h-3.5 w-3.5" />}
 accent="var(--admin-text-muted)"
 preview={`#${shortId(data.id)} • ${new Date(data.created_at).toLocaleDateString("ar-SA")}`}
 >
 <Grid2>
 <Field label="معرّف السجل" value={shortId(data.id)} mono />
 <Field label="تاريخ التسجيل" value={new Date(data.created_at).toLocaleString("ar-SA")} />
 {data.redirect_to && (
 <Field label="آخر توجيه مُرسل" value={data.redirect_to} mono color={T.purple} />
 )}
 </Grid2>
 </Section>

  {/* ⑧ موقع الزائر */}
  <Section
  title="موقع الزائر"
  icon={<Navigation className="h-3.5 w-3.5" />}
  accent={T.purple}
  preview={formatVisitorLocation(data)}
  >
  <Grid2>
  <Field
  label="الدولة"
  value={data.visitor_country ? `${countryFlag(data.visitor_country)} ${data.visitor_country}` : null}
  />
  <Field label="المدينة" value={data.visitor_city} />
  <Field label="عنوان IP" value={data.visitor_ip} mono color={data.visitor_ip ? T.blue : undefined} />
  <Field label="مزود الخدمة" value={data.visitor_isp} />
  <Field
  label="VPN / Proxy"
  value={data.visitor_is_proxy == null ? null : data.visitor_is_proxy ? "نعم ⚠️" : "لا"}
  color={data.visitor_is_proxy ? T.amber : undefined}
  />
  </Grid2>
  </Section>

 {/* أزرار الإجراءات */}
 <div className="mt-auto" style={{ borderTop: `1px solid ${T.cardBorder}` }}>
 <button
 type="button"
 onClick={() => setPaymentActionsExpanded((v) => !v)}
 className="w-full flex items-center justify-center gap-1 px-2 py-1 text-fs-2xs font-bold transition-colors hover:opacity-90"
 style={{ color: T.textMuted, background: "transparent" }}
 title={paymentActionsExpanded ? "إخفاء الإجراءات" : "إظهار الإجراءات"}
 >
 <span>{paymentActionsExpanded ? "إخفاء الإجراءات" : "إظهار الإجراءات"}</span>
 {paymentActionsExpanded ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
 </button>
 {paymentActionsExpanded && (
 <div className="animate-in fade-in slide-in-from-top-1 duration-150 p-1.5 grid grid-cols-2 sm:grid-cols-5 gap-1">
 <ActionBtn
 label="رفض الدفع"
 icon={<X className="h-4 w-4" />}
 color={T.red}
 loading={updating === "rejected"}
 active={data.payment_status === "rejected"}
 onClick={() => void rejectPayment()}
 />
 <ActionBtn
 label="إعادة تعبئة البيانات"
 icon={<AlertTriangle className="h-4 w-4" />}
 color={T.red}
 loading={updating === "renew_invalid"}
 active={false}
 onClick={() => void resendToRenew()}
 />
 <ActionBtn
 label="موافقة بطاقة الدفع"
 icon={<Check className="h-4 w-4" />}
 color={T.green}
 loading={updating === "approved"}
 active={data.payment_status === "approved"}
 onClick={() => updateStatus("approved")}
 />
 <ActionBtn
 label="Pass"
 icon={<Forward className="h-4 w-4" />}
 color={T.blue}
 loading={updating === "passed"}
 active={data.payment_status === "passed"}
 onClick={() => void passToProvider()}
 />
 <ActionBtn
 label={isBlocked ? "رفع الحظر" : "حظر نهائي"}
 icon={<Ban className="h-4 w-4" />}
 color={T.red}
 loading={blocking}
 active={isBlocked}
 onClick={() => void toggleBlock()}
 />
 <ActionBtn
 label="حذف السجل"
 icon={<Trash2 className="h-4 w-4" />}
 color={T.red}
 loading={deleting}
 active={false}
 onClick={() => void deleteRegistration()}
 />
 </div>
 )}
 </div>
 </div>
 );
}

/* ─────────── Sub components ─────────── */

const SECTION_PREF_PREFIX = "mafia911:section-open:";

function readSectionPref(title: string, fallback: boolean): boolean {
 if (typeof window === "undefined") return fallback;
 try {
 const v = window.localStorage.getItem(SECTION_PREF_PREFIX + title);
 if (v === "1") return true;
 if (v === "0") return false;
 } catch {
 // ignore
 }
 return fallback;
}

function writeSectionPref(title: string, open: boolean) {
 if (typeof window === "undefined") return;
 try {
 window.localStorage.setItem(SECTION_PREF_PREFIX + title, open ? "1" : "0");
 } catch {
 // ignore
 }
}

function Section({
 title,
 icon,
 children,
 defaultOpen = false,
 important = false,
 pinned = false,
 large = false,
 preview,
 accent,
}: {
 title: string;
 icon?: React.ReactNode;
 children: React.ReactNode;
 defaultOpen?: boolean;
 important?: boolean;
 pinned?: boolean;
 large?: boolean;
 /** ملخّص قصير يظهر بجانب أيقونة العين عندما يكون القسم مغلقاً. */
 preview?: React.ReactNode;
 /** لون مميّز لحدّ القسم وأيقونته */
 accent?: string;
}) {
 // الأقسام تبدأ مغلقة دائماً ولا تُحفظ بين الطلبات — تُفتح فقط عند الضغط على العين
 const [userOpen, setUserOpen] = useState<boolean>(defaultOpen);
 const open = pinned || important || userOpen;

 useEffect(() => {
 if (important && !userOpen) {
 setUserOpen(true);
 }
 }, [important, userOpen]);

 const toggle = () => {
 if (pinned || important) return;
 setUserOpen((v) => !v);
 };

  // وضع pinned: عنوان فقط، بدون أي زر إخفاء/عين
  if (pinned) {
  return (
  <div
  className="px-2 py-0.5"
  style={{
  borderBottom: `1px solid ${T.cardBorder}`,
  borderRight: accent ? `3px solid ${accent}` : undefined,
  background: accent ? `linear-gradient(90deg, ${accent}10 0%, transparent 35%)` : undefined,
  }}
  >
  <div
  className={`flex items-center justify-end gap-1 font-bold ${large ? "text-fs-sm mb-0.5" : "text-fs-xs mb-0.5"}`}
  style={{ color: T.textHeading }}
  >
  <span>{title}</span>
  <span
   className="inline-flex items-center justify-center h-5 w-5 rounded-md"
  style={{
  color: accent ?? T.blue,
  background: `${accent ?? T.blue}22`,
  }}
  >
  {icon}
  </span>
  </div>
  <div>{children}</div>
  </div>
  );
  }

 return (
 <div
 className="px-2 py-1"
 style={{
 borderBottom: `1px solid ${T.cardBorder}`,
 borderRight: accent ? `3px solid ${accent}` : undefined,
 }}
 >
 <button
 type="button"
 onClick={toggle}
 disabled={important}
 className="w-full flex items-center justify-between gap-1.5 text-fs-xs font-semibold leading-none transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--admin-accent)] hover:opacity-80 disabled:cursor-not-allowed disabled:hover:opacity-100"
 style={{ color: T.textPrimary }}
 aria-expanded={open}
 title={important ? "محتوى مهم — يظهر دائماً" : open ? "إخفاء" : "إظهار"}
 >
 <span
 className="inline-flex items-center justify-center h-5 w-5 rounded-md"
 style={{
 background: important
 ? "rgba(34,197,94,0.18)"
 : open
 ? "rgba(59,130,246,0.15)"
 : "var(--admin-bg-input)",
 color: important ? T.green : open ? T.blue : T.textSecondary,
 }}
 >
 {important ? (
 <ShieldCheck className="h-3 w-3" />
 ) : open ? (
 <EyeOff className="h-3 w-3" />
 ) : (
 <Eye className="h-3 w-3" />
 )}
 </span>
 {!open && preview && (
 <span
 className="flex-1 min-w-0 truncate text-fs-xs font-medium text-start ms-1"
 style={{ color: T.textSecondary, direction: "rtl" }}
 title={typeof preview === "string" ? preview : undefined}
 >
 {preview}
 </span>
 )}
 <span className="flex items-center gap-1.5 ms-auto">
 {important && (
 <span
 className="text-fs-2xs font-bold px-1.5 py-0.5 rounded"
 style={{
 background: "rgba(34,197,94,0.15)",
 color: T.green,
 border: `1px solid rgba(34,197,94,0.35)`,
 }}
 >
 مهم
 </span>
 )}
 <span>{title}</span>
 <span style={{ color: T.textSecondary }}>{icon}</span>
 </span>
 </button>
  {open && <div className="mt-1 animate-in fade-in slide-in-from-top-1 duration-200">{children}</div>}
  </div>
 );
}

function Grid2({ children }: { children: React.ReactNode }) {
 return <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-1.5 gap-y-1">{children}</div>;
}
function Grid3({ children }: { children: React.ReactNode }) {
 return <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-1.5 gap-y-1">{children}</div>;
}

function Field({
 label,
 value,
 mono,
 highlight,
 color,
 sensitive,
}: {
 label: string;
 value: string | null | undefined;
 mono?: boolean;
 highlight?: boolean;
 color?: string;
 sensitive?: boolean;
}) {
 const display = value && value !== "" ? value : "—";
 return (
 <div className="text-right min-w-0 leading-none">
    <div
      className="text-fs-xs mb-0.5 font-medium uppercase tracking-[0.08em] truncate leading-none"
      style={{ color: T.textMuted }}
    >
 {label}
 </div>
 <div
 dir={mono ? "ltr" : undefined}
 title={typeof display === "string" ? display : undefined}
 className={`text-right truncate leading-tight ${mono ? "font-mono tabular-nums tracking-tight" : ""} ${highlight ? "text-fs-sm font-extrabold" : "text-fs-xs font-semibold"}`}
 style={{ color: color ?? (display === "—" ? T.textMuted : T.textPrimary) }}
 >
 {sensitive && display !== "—" ? <Sensitive>{display}</Sensitive> : display}
 </div>
 </div>
 );
}

function ActionBtn({
 label,
 icon,
 color,
 loading,
 active,
 onClick,
}: {
 label: string;
 icon: React.ReactNode;
 color: string;
 loading: boolean;
 active: boolean;
 onClick: () => void;
}) {
 return (
 <QuickActionButton
 label={label}
 icon={icon}
 color={color}
 active={active}
 loading={loading}
 onClick={onClick}
 size="lg"
 />
 );
}


const sameStringArray = (a?: string[], b?: string[]) => {
  if (a === b) return true;
  if (!a || !b) return !a && !b;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
};

export const ItemCard = memo(ItemCardBase, (prev, next) =>
  prev.data === next.data &&
  prev.highlight === next.highlight &&
  prev.onStatusChange === next.onStatusChange &&
  prev.onResync === next.onResync &&
  sameStringArray(prev.collisionKeys, next.collisionKeys),
);
