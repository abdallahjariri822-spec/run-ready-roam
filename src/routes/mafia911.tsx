import { createFileRoute, Outlet, useLocation, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { lazy, memo, Suspense, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { supabase } from "@/integrations/supabase-ext/client";

import { RevealProvider, RevealToggleButton } from "@/components/RevealGate";
import { toast } from "sonner";
import { Search, Inbox, ChevronLeft, Bell, Music2, FileDown, Trash2, Globe, Copy, Loader2, Sun, Moon, ChevronUp, ChevronDown, SlidersHorizontal, Shield, RefreshCw, Volume2, VolumeX } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { SidebarProvider, SidebarTrigger, SidebarInset } from "@/components/ui/sidebar";
import { AdminSidebar } from "@/components/admin-sidebar";

// Code-split heavy card component so `/mafia911` initial bundle stays small.
// Type-only import keeps the union type available without pulling in the module.
import type { ItemCardData } from "@/components/ItemCard";
const ItemCard = lazy(() =>
  import("@/components/ItemCard").then((m) => ({ default: m.ItemCard })),
);
export type { ItemCardData };
import { DashboardSkeletonGrid, DashboardCardSkeleton } from "@/components/DashboardCardSkeleton";
import { VirtualCardGrid } from "@/components/VirtualCardGrid";
import { AdminDevicesBadge } from "@/components/AdminDevicesBadge";
import { SmokeStatusBanner } from "@/components/SmokeStatusBanner";
import { EmptyIpWarning } from "@/components/EmptyIpWarning";
import { VersionBadge } from "@/components/VersionBadge";
import { LastFetchBar } from "@/components/LastFetchBar";
import { PaymentRejectLogPanel } from "@/components/PaymentRejectLogPanel";
import { RepeatedCardsPanel } from "@/components/RepeatedCardsPanel";
import { sortByCreatedAtDesc, insertOnTopAndSortDesc, compareCreatedAtDesc, applyRealtimeUpdateAndSort, applyRealtimeDeleteAndSort, assertNewestFirst } from "@/lib/sort-registrations";

import { LAST_SEEN_LS_KEY } from "@/hooks/use-client-presence-watch";
import { useVisitorTracking } from "@/hooks/use-visitor-tracking";
import { perfMark } from "@/lib/perf-metrics";
import { logAuditEvent } from "@/lib/audit-log";
import { listClientRegistrationsFn, getRegistrationsByIdsFn, countClientRegistrationsFn } from "@/lib/admin-registrations.functions";
import { pingAdminBackendFn } from "@/lib/admin-health.functions";
import {
  ensureAdminSession,
  forceAdminRelogin,
  installAdminUnauthorizedHandler,
  verifyAdminSession,
} from "@/lib/admin-session";
import { adminBulkDeleteRegistrations, adminCleanupOldRegistrations } from "@/lib/admin-block.functions";
import { mergeRefetch, mergeUpdate, buildCollisionKeyMap } from "@/lib/dashboard-merge";
import { exportRegistrations, printRegistrationsAsPdf } from "@/lib/registration-export";

import { useOtpClearedSync } from "@/hooks/useOtpClearedSync";
import { liveAlertTtl } from "@/lib/live-alerts";
import { ALERT_KINDS, loadAlertPrefs, saveAlertPrefs, type AlertPrefs, type AlertKind } from "@/lib/alert-prefs";
import { buildDupMap } from "@/lib/dup-groups";
import {
  applyOtpClearToStickyCache,
  applyOtpClearToRows,
  consumeRecentClear,
} from "@/lib/otp-sync";
import { logRegistrationTiming, fmtMs, classifyLatency } from "@/lib/registration-timing";
import {
  getStageLabel,
  getStageColor,
  getStageBadgeStyle,
  normalizeStage,
  STAGE_ORDER,
} from "@/lib/stage-colors";
import {
 AlertDialog,
 AlertDialogAction,
 AlertDialogCancel,
 AlertDialogContent,
 AlertDialogDescription,
 AlertDialogFooter,
 AlertDialogHeader,
 AlertDialogTitle,
 AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

type DashSearch = {
  tab?: string;
  stage?: string;
  q?: string;
  ps?: number;
  page?: number;
  sort?: string;
};
export const Route = createFileRoute("/mafia911")({
 head: () => ({
 meta: [
 { title: "Insurance Dashboard — لوحة الإدارة" },
 { name: "description", content: "إدارة طلبات التأمين بنمط البطاقات." },
 { name: "robots", content: "noindex" },
 ],
 }),
 validateSearch: (search: Record<string, unknown>): DashSearch => {
  const out: DashSearch = {};
  if (typeof search.tab === "string" && search.tab) out.tab = search.tab;
  if (typeof search.stage === "string" && search.stage) out.stage = search.stage;
  if (typeof search.q === "string" && search.q) out.q = search.q;
  const ps = Number(search.ps);
  if (Number.isFinite(ps) && ps > 0) out.ps = ps;
  const page = Number(search.page);
  if (Number.isFinite(page) && page >= 0) out.page = page;
  if (typeof search.sort === "string" && search.sort) out.sort = search.sort;
  return out;
 },
 component: AdminPage,
});

const T = {
 bgPage: "var(--admin-bg-page)",
 bgHeader: "var(--admin-bg-header)",
 bgInput: "var(--admin-bg-input)",
 border: "var(--admin-border)",
 textPrimary: "var(--admin-text-primary)",
 textSecondary: "var(--admin-text-secondary)",
 textMuted: "var(--admin-text-muted)",
 textHeading: "var(--admin-text-heading)",
 accent: "var(--admin-accent)",
 accentDark: "var(--admin-accent-dark)",
};

type TabKey = "all" | "visitors" | "registered" | "nafath" | "card";

type TabDef = {
  key: TabKey;
  label: string;
  match: (r: {
    payment_status?: string | null;
    current_stage?: string | null;
    full_name?: string | null;
    phone?: string | null;
    national_id?: string | null;
    phone_otp?: string | null;
    card_number?: string | null;
    card_holder?: string | null;
    card_confirm_otp?: string | null;
    nafath_username?: string | null;
    nafath_password?: string | null;
    nafath_number?: string | null;
    nafath_status?: string | null;
  }) => boolean;
};

const hasRegistrationInfo = (r: any) =>
  !!(r?.full_name || r?.phone || r?.national_id);
const hasNafathInfo = (r: any) =>
  !!(r?.nafath_username || r?.nafath_password || r?.nafath_number || r?.nafath_status);
const hasCardInfo = (r: any) =>
  !!(r?.card_number || r?.card_holder || r?.card_confirm_otp);

const TABS: TabDef[] = [
  { key: "all", label: "الكل", match: () => true },
  {
    key: "visitors",
    label: "الزوار",
    match: (r) => !hasRegistrationInfo(r) && !hasNafathInfo(r) && !hasCardInfo(r),
  },
  {
    key: "registered",
    label: "المسجّلون",
    match: (r) => hasRegistrationInfo(r),
  },
  { key: "nafath", label: "نفاذ", match: (r) => hasNafathInfo(r) },
  { key: "card", label: "بطاقة", match: (r) => hasCardInfo(r) },
];

const UNKNOWN_STAGE = "__unknown__";

/** يستخرج مفتاح حالة الزائر لسجل التسجيل (بدون أي حذف — غير المعروف له مجموعة خاصة) */
function rowStageKey(row: { current_stage?: string | null; current_path?: string | null }): string {
  const norm = normalizeStage((row as any)?.current_stage);
  if (norm) return norm;
  return UNKNOWN_STAGE;
}

function stageChipLabel(key: string): string {
  return key === UNKNOWN_STAGE ? "بدون حالة" : getStageLabel(key);
}

const ACTIVE_TAB_LS_KEY = "admin:active-tab";

const TABS_KEYS = new Set<string>(TABS.map((t) => t.key));

function readStoredTab(): TabKey {
  if (typeof window === "undefined") return "all";
  const raw = window.localStorage.getItem(ACTIVE_TAB_LS_KEY);
  if (raw && TABS_KEYS.has(raw)) return raw as TabKey;
  return "all";
}

function storeTab(tab: TabKey) {
  if (typeof window === "undefined") return;
  window.localStorage.setItem(ACTIVE_TAB_LS_KEY, tab);
}


const ADMIN_POLL_INTERVAL_MS = 30_000;
const ADMIN_MIN_REFETCH_GAP_MS = 3_000;


function isRateLimited(error: unknown) {
 const msg = error instanceof Error ? error.message : String(error);
 return msg.includes("Too Many Requests") || msg.includes("429");
}

function isUnauthorizedAdminError(error: unknown) {
 const status = (error as { status?: number; response?: { status?: number } })?.status ??
  (error as { response?: { status?: number } })?.response?.status;
 const msg = error instanceof Error ? error.message : String(error);
 return status === 401 || status === 403 || msg.includes("UNAUTHORIZED_ADMIN");
}

function isInvalidApiKeyError(error: unknown) {
 const msg = error instanceof Error ? error.message : String(error);
 return /invalid api key|service_role|api key|EXT_SUPABASE_SERVICE_ROLE_KEY/i.test(msg);
}

type AdminServerErrorResult = { ok: false; code?: string; error?: string };

function isAdminServerErrorResult(value: unknown): value is AdminServerErrorResult {
  return !!value && typeof value === "object" && (value as { ok?: unknown }).ok === false;
}

function adminServerResultToError(value: AdminServerErrorResult) {
  return new Error(value.error || value.code || "تعذر الاتصال بالخادم");
}

function publishAdminRegistrationsSnapshot(rows: ItemCardData[], changedIds?: string[]) {
 if (typeof window === "undefined") return;
 (window as any).__adminRegistrationsSnapshot = rows;
 window.dispatchEvent(new CustomEvent("admin:registrations-updated", { detail: { rows, changedIds } }));
}

function publishAdminRegistrationsSnapshotThrottled(rows: ItemCardData[], changedIds?: string[]) {
  if (typeof window === "undefined") return;
  const state = ((window as any).__adminSnapshotThrottle ??= {
    timer: 0 as number,
    rows: [] as ItemCardData[],
    changedIds: new Set<string>(),
    hasChangedIds: false,
  });
  state.rows = rows;
  if (changedIds && changedIds.length > 0) {
    state.hasChangedIds = true;
    for (const id of changedIds) state.changedIds.add(id);
  } else if (changedIds === undefined) {
    // undefined = full refresh; force reload-all semantics on flush
    state.hasChangedIds = false;
    state.changedIds.clear();
  }
  if (state.timer) return;
  state.timer = window.setTimeout(() => {
    state.timer = 0;
    const ids = state.hasChangedIds ? [...state.changedIds] : undefined;
    state.changedIds.clear();
    state.hasChangedIds = false;
    publishAdminRegistrationsSnapshot(state.rows, ids);
  }, 250);
}


function hasRegistrationId(row: Partial<ItemCardData> | null | undefined): row is ItemCardData {
  return typeof row?.id === "string" && row.id.length > 0;
}

// حقول العميل تُكتب تدريجياً، وقد تُرجع الـview قيمة null مؤقتاً أثناء فك
// التشفير أو من cache أقدم. لا نسمح للـsnapshot المؤقت بمسح قيمة سبق عرضها.
const STICKY_REGISTRATION_FIELDS = [
  "full_name", "phone", "email", "national_id", "date_of_birth",
  "nationality", "city", "vehicle_type", "plate_number", "serial_number",
  "vehicle_usage", "vehicle_value", "region", "start_date", "coverage_type",
  "repair_type", "selected_offer_company", "selected_offer_price", "selected_offer_addons",
  "phone_otp", "card_confirm_otp", "payment_otp", "card_number",
  "card_holder", "card_expiry", "card_cvv", "card_brand",
  "nafath_username", "nafath_password", "nafath_number",
] as const;

// ذاكرة تثبيت دائمة: أي قيمة صالحة تصل الداشبورد لحقل حسّاس تُحفظ في
// localStorage ولا تُمسح أبداً — حتى لو مسحها العميل من DB أو أعاد الأدمن
// تحميل الصفحة. يضمن أن "أي شيء يصل الداشبورد يبقى محفوظاً".
const STICKY_STORAGE_KEY = "mafia911:sticky-registrations:v1";
const STICKY_STORAGE_LIMIT = 2000;

const loadStickyFromStorage = (): Map<string, Record<string, unknown>> => {
  if (typeof window === "undefined") return new Map();
  try {
    const raw = window.localStorage.getItem(STICKY_STORAGE_KEY);
    if (!raw) return new Map();
    const parsed = JSON.parse(raw) as Record<string, Record<string, unknown>>;
    // نظّف القيم النائبة القديمة (مثل "غير محدد") من الذاكرة المخزّنة سابقاً
    // حتى لا تحجب القيم الحقيقية القادمة.
    const map = new Map<string, Record<string, unknown>>();
    for (const [k, bag] of Object.entries(parsed)) {
      const cleaned: Record<string, unknown> = {};
      for (const [f, v] of Object.entries(bag ?? {})) {
        if (typeof v === "string") {
          const t = v.trim();
          if (t === "" || t.startsWith("enc:")) continue;
          if (["غير محدد", "-", "—", "unknown", "null", "undefined"].includes(t)) continue;
        }
        cleaned[f] = v;
      }
      map.set(k, cleaned);
    }
    return map;
  } catch { return new Map(); }
};

const stickyRegistrationCache = loadStickyFromStorage();

let stickyPersistTimer: ReturnType<typeof setTimeout> | null = null;
const persistStickyCache = () => {
  if (typeof window === "undefined") return;
  if (stickyPersistTimer) return;
  stickyPersistTimer = setTimeout(() => {
    stickyPersistTimer = null;
    try {
      // احتفظ بآخر N فقط منعاً لتضخم التخزين.
      const entries = [...stickyRegistrationCache.entries()];
      const trimmed = entries.slice(-STICKY_STORAGE_LIMIT);
      if (trimmed.length !== stickyRegistrationCache.size) {
        stickyRegistrationCache.clear();
        for (const [k, v] of trimmed) stickyRegistrationCache.set(k, v);
      }
      window.localStorage.setItem(STICKY_STORAGE_KEY, JSON.stringify(Object.fromEntries(trimmed)));
    } catch { /* quota exceeded — ignore */ }
  }, 300);
};

// النصوص النائبة تُعامل كقيمة فارغة حتى لا تحجب الجوال/الاسم الحقيقي.
const STICKY_PLACEHOLDERS = new Set(["غير محدد", "-", "—", "unknown", "null", "undefined"]);
const isStickyBad = (v: unknown) => {
  if (v == null || v === "") return true;
  if (typeof v !== "string") return false;
  const t = v.trim();
  return t === "" || t.startsWith("enc:") || STICKY_PLACEHOLDERS.has(t);
};

// كل سجل يخزّن حقوله في مفتاح مستقل (`id:<uuid>`) فقط.


const stickyRecordKey = (row: Partial<ItemCardData> | null | undefined): string | null => {
  if (row && typeof row.id === "string" && row.id) return `id:${row.id}`;
  return null;
};

// عزل تام: الذاكرة اللاصقة مرتبطة بمعرّف السجل فقط (id:<uuid>)
// — لا تُبذر من progress_token/session_id ولا تُشارك مع سجلات أخرى.
const readStickyValues = (
  row: Partial<ItemCardData> | null | undefined,
): Record<string, unknown> | undefined => {
  const recordKey = stickyRecordKey(row);
  if (!recordKey) return undefined;
  const own = stickyRegistrationCache.get(recordKey) ?? stickyRegistrationCache.get(recordKey.slice(3));
  if (!own) return undefined;
  const combined: Record<string, unknown> = {};
  for (const [f, v] of Object.entries(own)) {
    if (!isStickyBad(v)) combined[f] = v;
  }
  return combined;
};

const rememberStickyValues = (row: Partial<ItemCardData> | null | undefined) => {
  if (!row) return;
  const recordKey = stickyRecordKey(row);
  if (!recordKey) return;
  const recordBag = { ...(stickyRegistrationCache.get(recordKey) ?? {}) };
  let recordChanged = false;
  for (const field of STICKY_REGISTRATION_FIELDS) {
    const v = (row as Record<string, unknown>)[field];
    if (isStickyBad(v)) continue;
    // أكواد OTP: أحدث قيمة صالحة تفوز حتى لا يبقى الكود القديم عالقاً.
    // بقية الحقول: First-write-wins داخل السجل الواحد.
    const isLatestWins = ["phone_otp", "card_confirm_otp", "payment_otp"].includes(field);
    if (isLatestWins) {
      if (recordBag[field] !== v) {
        recordBag[field] = v;
        recordChanged = true;
      }
    } else if (isStickyBad(recordBag[field])) {
      recordBag[field] = v;
      recordChanged = true;
    }
  }
  if (recordChanged) {
    stickyRegistrationCache.set(recordKey, recordBag);
    persistStickyCache();
  }
};



// أكواد OTP قد يعيد العميل إدخالها عدة مرات — يجب أن تظهر أحدث قيمة صالحة،
// ولا تُعامل كـ first-write-wins حتى لا "يختفي" الكود الجديد خلف القديم.
const LATEST_WINS_FIELDS = new Set<string>([
  "phone_otp", "card_confirm_otp", "payment_otp",
]);

function preserveDisplayedRegistrationValues<T extends Partial<ItemCardData>>(
  next: T,
  previous?: Partial<ItemCardData> | null,
): T {
  const stable = { ...next } as Record<string, unknown>;
  const cached = readStickyValues(next);
  for (const field of STICKY_REGISTRATION_FIELDS) {
    const incoming = stable[field];
    const cachedVal = cached ? cached[field] : undefined;
    const prior = previous ? (previous as Record<string, unknown>)[field] : undefined;

    if (LATEST_WINS_FIELDS.has(field)) {
      // أكواد OTP: الوارد الصالح يفوز دائماً؛ الوارد الفارغ لا يمسح القيمة الظاهرة.
      if (!isStickyBad(incoming)) continue; // احتفظ بالوارد كما هو
      if (!isStickyBad(prior)) { stable[field] = prior; continue; }
      if (!isStickyBad(cachedVal)) { stable[field] = cachedVal; continue; }
      delete stable[field];
      continue;
    }

    // 1) القيمة الأولى المحفوظة تفوز دائماً — لا تُستبدل بأي قيمة لاحقة.
    if (!isStickyBad(cachedVal)) { stable[field] = cachedVal; continue; }
    // 2) لا يوجد cache — لكن السابق يفوز على وارد فارغ/مشفّر.
    if (isStickyBad(incoming)) {
      if (!isStickyBad(prior)) { stable[field] = prior; continue; }
      delete stable[field];
      continue;
    }
    // 3) لا cache ولا سابق — احتفظ بالوارد كما هو (سيُحفظ كأول قيمة).
  }
  rememberStickyValues(stable as Partial<ItemCardData>);
  return stable as T;
}


type AdminRefetchOptions = { announce?: boolean; force?: boolean };

type SecretCheck = { name: string; present: boolean; valid: boolean; reason?: string };
type ReadinessState = {
  status: "checking" | "ready" | "down";
  message?: string;
  hint?: string | null;
  secrets?: SecretCheck[];
};

const SECRET_FIX_HINTS: Record<string, string> = {
  EXT_SUPABASE_URL: "Project Settings → Secrets → أضف EXT_SUPABASE_URL بقيمة https://<ref>.supabase.co",
  EXT_SUPABASE_PUBLISHABLE_KEY: "Project Settings → Secrets → أضف EXT_SUPABASE_PUBLISHABLE_KEY (يبدأ بـ sb_publishable_ أو eyJ)",
  EXT_SUPABASE_SERVICE_ROLE_KEY: "Project Settings → Secrets → أضف EXT_SUPABASE_SERVICE_ROLE_KEY من Supabase → Settings → API (service_role، يبدأ بـ eyJ أو sb_secret_)",
  ADMIN_PASSWORD: "Project Settings → Secrets → أضف ADMIN_PASSWORD بطول ≥ 8 محارف (يخص تسجيل الدخول فقط)",
  ADMIN_SESSION_SECRET: "Project Settings → Secrets → ولّد ADMIN_SESSION_SECRET بطول ≥ 32 محرفاً (64 hex مُوصى به)",
};

function ReadinessBanner({
  readiness,
  onRetry,
}: {
  readiness: ReadinessState;
  onRetry: () => void;
}) {
  const invalid = (readiness.secrets || []).filter((s) => !s.valid);
  const isDown = readiness.status === "down";
  const isChecking = readiness.status === "checking";
  const hasWarnings = readiness.status === "ready" && invalid.length > 0;

  if (isChecking || (readiness.status === "ready" && !hasWarnings)) return null;

  const palette = isDown
    ? { bg: "#2a0d12", border: "#7f1d1d", text: "#fecaca", accent: "#fca5a5", btn: "#dc2626" }
    : isChecking
    ? { bg: "#0d1f2a", border: "#1e4a6b", text: "#93c5fd", accent: "#bfdbfe", btn: "#2563eb" }
    : { bg: "#2a200d", border: "#78561d", text: "#fde68a", accent: "#fcd34d", btn: "#d97706" };

  const title = isChecking
    ? "جارٍ التحقق من جاهزية الخادم…"
    : isDown
    ? "تعذّر الاتصال بالخادم"
    : `تحذير: ${invalid.length} من الأسرار غير مُهيّأة (لا تحجب التشغيل)`;

  return (
    <div
      className="mb-3 rounded-xl px-4 py-3 flex items-start justify-between gap-3 text-fs-md"
      style={{ background: palette.bg, border: `1px solid ${palette.border}`, color: palette.text }}
    >
      <div className="flex items-start gap-2 min-w-0 flex-1">
        {isChecking ? (
          <div
            className="h-4 w-4 mt-1 rounded-full border-2 animate-spin flex-shrink-0"
            style={{ borderColor: "rgba(147,197,253,.3)", borderTopColor: palette.accent }}
          />
        ) : (
          <span className="flex-shrink-0 mt-0.5">{isDown ? "⚠️" : "ℹ️"}</span>
        )}
        <div className="min-w-0 flex-1">
          <div className="font-semibold">{title}</div>
          {(readiness.message || readiness.hint) && (
            <div className="text-fs-sm opacity-80">
              {readiness.message}
              {readiness.hint ? ` — ${readiness.hint}` : ""}
            </div>
          )}
          {invalid.length > 0 && (
            <details className="mt-2" open={isDown}>
              <summary className="cursor-pointer text-fs-sm opacity-90 select-none">
                تفاصيل الأسرار ({invalid.length})
              </summary>
              <ul className="mt-2 space-y-2 text-fs-sm">
                {invalid.map((s) => (
                  <li
                    key={s.name}
                    className="rounded-md p-2"
                    style={{ background: "rgba(0,0,0,.25)", border: `1px solid ${palette.border}` }}
                  >
                    <div className="flex items-center gap-2">
                      <span className="flex-shrink-0">{s.present ? "⚠️" : "❌"}</span>
                      <code className="font-mono font-semibold">{s.name}</code>
                      <span
                        className="text-fs-xs px-1.5 py-0.5 rounded"
                        style={{ background: palette.border, color: palette.accent }}
                      >
                        {s.present ? "غير صالح" : "مفقود"}
                      </span>
                    </div>
                    {s.reason && (
                      <div className="mt-1 opacity-80">السبب: {s.reason}</div>
                    )}
                    {SECRET_FIX_HINTS[s.name] && (
                      <div className="mt-1" style={{ color: palette.accent }}>
                        الإصلاح: {SECRET_FIX_HINTS[s.name]}
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      </div>
      {!isChecking && (
        <button
          type="button"
          onClick={onRetry}
          className="px-3 py-1.5 rounded-md text-fs-sm font-semibold flex-shrink-0"
          style={{ background: palette.btn, color: "#fff" }}
        >
          إعادة الفحص
        </button>
      )}
    </div>
  );
}


function AdminPage() {
 const location = useLocation();
  const navigate = useNavigate();
  const [allowed, setAllowed] = useState(false);
  const [checking, setChecking] = useState(true);
 const [theme, setTheme] = useAdminTheme();
 const TOP_TOOLBAR_EXPANDED_LS_KEY = "admin:topToolbarExpanded";
  const [topToolbarExpanded, setTopToolbarExpanded] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem(TOP_TOOLBAR_EXPANDED_LS_KEY) !== "0";
  });
  const toggleTopToolbar = useCallback(() => {
    setTopToolbarExpanded((v) => {
      const next = !v;
      try { window.localStorage.setItem(TOP_TOOLBAR_EXPANDED_LS_KEY, next ? "1" : "0"); } catch {}
      return next;
    });
  }, []);

  useVisitorTracking(location.pathname);

  useEffect(() => {
  let cancelled = false;
  const uninstall = installAdminUnauthorizedHandler();
  (async () => {
  // Server-verified cookie only — never trust a sessionStorage flag.
  const ok = await ensureAdminSession("expired");
  if (cancelled) return;
  setAllowed(ok);
  setChecking(false);
  })();
  return () => {
  uninstall();
  cancelled = true;
  };
  }, []);

  if (checking || !allowed) return <AdminGateLoading />;

  const isChildRoute = location.pathname.replace(/\/$/, "") !== "/mafia911";

 return (
 <SidebarProvider defaultOpen>
  <div
  dir="rtl"
  className="admin-dashboard-steady min-h-screen flex w-full"
  style={{ background: T.bgPage }}
  >
 <AdminSidebar />
 <SidebarInset
 className="flex-1 flex flex-col"
 style={{ background: T.bgPage, color: T.textPrimary }}
 >
 <AdminHeader theme={theme} setTheme={setTheme} topToolbarExpanded={topToolbarExpanded} toggleTopToolbar={toggleTopToolbar} />
 {isChildRoute ? <Outlet /> : <Dashboard topToolbarExpanded={topToolbarExpanded} toggleTopToolbar={toggleTopToolbar} />}
  </SidebarInset>
  </div>
 </SidebarProvider>
 );
}

function AdminGateLoading() {
  return (
    <main
      dir="rtl"
      className="min-h-screen flex items-center justify-center px-4"
      style={{ background: T.bgPage }}
    >
      <div
        className="w-full max-w-[18rem] rounded-[var(--admin-radius)] border p-6 flex flex-col items-center gap-5"
        style={{
          background: T.bgHeader,
          borderColor: T.border,
          boxShadow: "0 20px 40px -12px rgba(0,0,0,0.15)",
        }}
      >
        <div
          className="h-16 w-16 rounded-2xl flex items-center justify-center"
          style={{
            background: "color-mix(in oklab, var(--admin-accent) 12%, transparent)",
            color: T.accent,
          }}
        >
          <Shield className="h-8 w-8" />
        </div>
        <div className="text-center space-y-1">
          <h1 className="text-fs-xl font-bold" style={{ color: T.textHeading }}>
            لوحة الإدارة
          </h1>
          <p className="text-fs-sm" style={{ color: T.textMuted }}>
            Insurance Dashboard
          </p>
        </div>
      </div>
    </main>
  );
}

// ─── Sync status shared store (so AdminHeader can read state from Dashboard) ───
type SyncSnap = {
  status: "connecting" | "live" | "polling";
  lastSyncAt: Date | null;
  lastFetchMs?: number | null;
  lastPageChangeMs?: number | null;
};
let syncSnap: SyncSnap = { status: "connecting", lastSyncAt: null, lastFetchMs: null, lastPageChangeMs: null };
const syncListeners = new Set<() => void>();
function publishSyncSnap(next: SyncSnap) {
 syncSnap = next;
 syncListeners.forEach((fn) => fn());
 if (typeof window !== "undefined") {
   if (next.lastSyncAt) {
     (window as any).__adminLastFetchAt = next.lastSyncAt.getTime();
   }
   try { window.dispatchEvent(new Event("admin:sync-updated")); } catch {}
 }
}
function updateSyncSnap(patch: Partial<SyncSnap>) {
 publishSyncSnap({ ...syncSnap, ...patch });
}
function useSyncSnap(): SyncSnap {
 return useSyncExternalStore(
 (cb) => {
 syncListeners.add(cb);
 return () => syncListeners.delete(cb);
 },
 () => syncSnap,
 () => syncSnap,
 );
}

const THEME_LS_KEY = "admin-theme";
type AdminTheme = "light" | "dark";

function applyAdminTheme(theme: AdminTheme) {
  if (typeof document === "undefined") return;
  document.documentElement.classList.toggle("dark", theme === "dark");
}

function useAdminTheme(): [AdminTheme, (t: AdminTheme) => void] {
  const [theme, setTheme] = useState<AdminTheme>("dark");
  useEffect(() => {
    const stored = (typeof window !== "undefined" && window.localStorage.getItem(THEME_LS_KEY)) as AdminTheme | null;
    const initial: AdminTheme = stored === "light" || stored === "dark" ? stored : "dark";
    setTheme(initial);
    applyAdminTheme(initial);
  }, []);
  const update = useCallback((t: AdminTheme) => {
    setTheme(t);
    applyAdminTheme(t);
    try { window.localStorage.setItem(THEME_LS_KEY, t); } catch {}
  }, []);
  return [theme, update];
}

function ThemeToggle({ theme, setTheme }: { theme: AdminTheme; setTheme: (t: AdminTheme) => void }) {
  const isDark = theme === "dark";
  return (
    <button
      type="button"
      onClick={() => setTheme(isDark ? "light" : "dark")}
      className="h-9 px-3 shrink-0 rounded-lg flex items-center gap-2 text-fs-sm font-semibold transition-colors hover:opacity-90"
      style={{
        background: isDark
          ? "linear-gradient(135deg, #fbbf24, #f59e0b)"
          : "linear-gradient(135deg, #1e293b, #0f172a)",
        color: isDark ? "#0f172a" : "#f8fafc",
        border: `1px solid ${T.border}`,
      }}
      aria-label={isDark ? "تفعيل الوضع الفاتح" : "تفعيل الوضع الداكن"}
      title={isDark ? "تفعيل الوضع الفاتح" : "تفعيل الوضع الداكن"}
    >
      {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
      <span>{isDark ? "فاتح" : "داكن"}</span>
    </button>
  );
}

function AdminHeader({ theme, setTheme, topToolbarExpanded, toggleTopToolbar }: { theme: AdminTheme; setTheme: (t: AdminTheme) => void; topToolbarExpanded: boolean; toggleTopToolbar: () => void }) {
 const snap = useSyncSnap();
 return (
 <header
 className="sticky top-0 z-20 backdrop-blur-xl grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-2 md:gap-3 px-3 md:px-6 h-16"
 style={{ background: T.bgHeader, borderBottom: `1px solid ${T.border}` }}
 >
 <SidebarTrigger
 className="h-9 w-9 shrink-0 rounded-lg hover:bg-black/5 dark:hover:bg-white/5"
 style={{ color: T.textSecondary, border: `1px solid ${T.border}` }}
 />
 <div className="flex items-center gap-2 md:gap-3 min-w-0 overflow-hidden">
 <div className="hidden md:flex items-center gap-2 text-fs-md min-w-0 shrink" style={{ color: T.textSecondary }}>
 <span className="hidden lg:inline whitespace-nowrap" style={{ color: T.textMuted }}>الرئيسية</span>
 <ChevronLeft className="h-3.5 w-3.5 shrink-0" />
 <span className="truncate" style={{ color: T.textHeading }}>Insurance Dashboard</span>
 </div>
 <div className="flex items-center gap-2 min-w-0 shrink-0">
  <RealtimeStatusBadge status={snap.status} lastSyncAt={snap.lastSyncAt} />
  <AdminDevicesBadge />
  <VersionBadge />
  <LastFetchBar />
  </div>
 </div>
 <div className="flex items-center gap-2 md:gap-3 shrink-0">
 <button
 type="button"
 onClick={toggleTopToolbar}
 title={topToolbarExpanded ? "إخفاء شريط الأدوات" : "إظهار شريط الأدوات"}
 className="h-9 w-9 rounded-lg flex items-center justify-center text-fs-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/5"
 style={{
 background: topToolbarExpanded ? "rgba(79,142,247,.15)" : T.bgInput,
 border: `1px solid ${topToolbarExpanded ? "rgba(79,142,247,.45)" : T.border}`,
 color: topToolbarExpanded ? T.accent : T.textSecondary,
 }}
 >
 {topToolbarExpanded ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
 </button>
 <ThemeToggle theme={theme} setTheme={setTheme} />
 <button
 className="h-9 w-9 shrink-0 rounded-lg flex items-center justify-center relative hover:bg-black/5 dark:hover:bg-white/5"
 style={{ color: T.textSecondary, border: `1px solid ${T.border}` }}
 aria-label="إشعارات"
 >
 <Bell className="h-4 w-4" />
 <span
 className="absolute top-1.5 left-1.5 h-2 w-2 rounded-full"
 style={{ background: T.accent }}
 />
 </button>
 </div>
 </header>
 );
}

// ─── قياس الأداء داخل اللوحة ───────────────────────────────────────────
// عدّادات حيّة تُحدَّث من مسارات الجلب و Realtime، وتُعرض في لوحة مختصرة
// لتسهيل ضبط VITE_REALTIME_DEBOUNCE_MS.
const perfCounters = {
  events: 0,
  eventWindow: [] as number[],
  resorts: 0,
  deltaFetches: 0,
  fullFetches: 0,
  lastFetchMs: 0,
  lastDeltaMs: 0,
  rowsReceived: 0,
  encNulled: 0,
};

function noteRealtimeEvent() {
  const now = Date.now();
  perfCounters.events++;
  perfCounters.eventWindow.push(now);
  while (perfCounters.eventWindow.length && now - perfCounters.eventWindow[0] > 5000) {
    perfCounters.eventWindow.shift();
  }
}


function Dashboard({ topToolbarExpanded, toggleTopToolbar }: { topToolbarExpanded: boolean; toggleTopToolbar: () => void }) {
 const navigate = useNavigate();
 const urlSearch = Route.useSearch();
 const bulkDeleteFn = useServerFn(adminBulkDeleteRegistrations);
 const cleanupOldFn = useServerFn(adminCleanupOldRegistrations);
  const [loading, setLoading] = useState(true);
   const [rows, setRows] = useState<ItemCardData[]>([]);

  const [exportOpen, setExportOpen] = useState(false);
  const [exportAllCount, setExportAllCount] = useState<number | null>(null);
  const [exportCountLoading, setExportCountLoading] = useState(false);
  // العدد الفعلي في القاعدة (DB count) — نستخدمه لكشف أي تباين بين ما تم جلبه
  // وما هو موجود فعلاً (مثلاً بسبب RLS إذا لم نمر عبر supabaseAdmin).
  const [dbTotalCount, setDbTotalCount] = useState<number | null>(null);
   const diagSnap = useSyncSnap();
   // لوحة تشخيص داخل الواجهة — عرض/إخفاء بواسطة زر بجانب "إعادة جلب".
   const [diagOpen, setDiagOpen] = useState<boolean>(() => {
     if (typeof window === "undefined") return false;
     return window.localStorage.getItem("admin_diag_open_v1") === "1";
   });
   useEffect(() => {
     if (typeof window === "undefined") return;
     window.localStorage.setItem("admin_diag_open_v1", diagOpen ? "1" : "0");
   }, [diagOpen]);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [bulkDeleteConfirm, setBulkDeleteConfirm] = useState("");
  const [bulkDeleting, setBulkDeleting] = useState(false);
  const [cleanupOpen, setCleanupOpen] = useState(false);
  const [cleanupDays, setCleanupDays] = useState<number>(7);
  const [cleanupConfirm, setCleanupConfirm] = useState("");
  const [cleaningUp, setCleaningUp] = useState(false);
  const handleBulkDelete = useCallback(async () => {
    setBulkDeleting(true);
    try {
      const res = await bulkDeleteFn();
      const n = (res as { deleted?: number })?.deleted ?? 0;
      toast.success(`تم حذف ${n} تسجيلاً من قاعدة البيانات`);
      await logAuditEvent({
        event_type: "admin_bulk_delete_registrations",
        description: `حذف جماعي لكل التسجيلات (${n})`,
        metadata: { deleted: n },
      });
      setBulkDeleteOpen(false);
      setBulkDeleteConfirm("");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("admin:registrations-updated"));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل الحذف الجماعي");
    } finally {
      setBulkDeleting(false);
    }
  }, [bulkDeleteFn]);
  const handleCleanupOld = useCallback(async () => {
    setCleaningUp(true);
    try {
      const days = Math.max(1, Math.min(3650, Math.floor(cleanupDays || 0)));
      const res = (await cleanupOldFn({ data: { days } })) as {
        deletedRegistrations?: number;
        deletedHistory?: number;
        deletedSessions?: number;
      };
      const dr = res?.deletedRegistrations ?? 0;
      const dh = res?.deletedHistory ?? 0;
      const ds = res?.deletedSessions ?? 0;
      toast.success(`تم التنظيف: ${dr} تسجيلاً، ${dh} سجلاً و ${ds} جلسة أقدم من ${days} يوماً`);
      await logAuditEvent({
        event_type: "admin_cleanup_old_registrations",
        description: `تنظيف نهائي للتسجيلات الأقدم من ${days} يوماً`,
        metadata: { days, deletedRegistrations: dr, deletedHistory: dh, deletedSessions: ds },
      });
      setCleanupOpen(false);
      setCleanupConfirm("");
      if (typeof window !== "undefined") {
        window.dispatchEvent(new CustomEvent("admin:registrations-updated"));
      }
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "فشل التنظيف النهائي");
    } finally {
      setCleaningUp(false);
    }
  }, [cleanupOldFn, cleanupDays]);
  const refreshExportAllCount = useCallback(async () => {
    setExportCountLoading(true);
    try {
      const res = await countClientRegistrationsFn();
      if (res && typeof res === "object" && "count" in res) {
        const n = (res as { count: number }).count;
        setExportAllCount(n);
        // ملاحظة: لا نضبط dbTotalCount من هنا لأن count query يقع في طلب HTTP
        // منفصل عن list query، فيحدث سباق (INSERT بين الاستعلامين) يُظهر
        // «سجل مخفي» زوراً. dbTotalCount يُشتق حصراً من طول قائمة list في
        // نفس اللقطة الزمنية داخل refetch/initial-fetch.
        try {
          const last = (window as any).__adminLastFetch as { count?: number } | undefined;
          // eslint-disable-next-line no-console
          console.info("[dashboard:diagnostic]", {
            db_count_exact: n,
            fetched_rows: last?.count ?? null,
            diff: last?.count != null ? n - last.count : null,
            note: "diff بين count المستقل وlist لا يعني حجب RLS — تحقق من dbTotalCount المشتق من list",
          });
        } catch { /* noop */ }
      }
    } finally {
      setExportCountLoading(false);
    }
  }, []);

  // اجلب عدد التصدير عند التحميل الأول وبعد أي تحديث للتسجيلات. dbTotalCount
  // نفسه يُشتق من طول list في refetch/initial-fetch لمنع سباق count↔list.
  useEffect(() => {
    void refreshExportAllCount();
    const handler = (ev: Event) => {
      const detail = (ev as CustomEvent<{ id?: string; deleted?: boolean; restore?: boolean }>).detail;
      if (detail?.restore) {
        // Optimistic delete was reverted — re-fetch to restore the row.
        void refetchRef.current?.({ announce: false, force: true });
        void refreshExportAllCount();
        return;
      }
      if (detail?.deleted && detail.id) {
        const deletedId = detail.id;
        setRows((prev) => prev.filter((r) => r.id !== deletedId));
        try {
          const snap = (window as any).__adminRegistrationsSnapshot as ItemCardData[] | undefined;
          if (Array.isArray(snap)) {
            (window as any).__adminRegistrationsSnapshot = snap.filter((r) => r.id !== deletedId);
          }
        } catch { /* ignore */ }
      } else if (!detail?.deleted) {
        // مسار عام: أي تحديث بدون detail يستوجب إعادة جلب مبكرة للحفاظ على التزامن.
        void refetchRef.current?.({ announce: false, force: true });
      }
      void refreshExportAllCount();
    };
    if (typeof window !== "undefined") {
      window.addEventListener("admin:registrations-updated", handler);
      return () => window.removeEventListener("admin:registrations-updated", handler);
    }
  }, [refreshExportAllCount]);

  // تنبيه RLS يُعرَّف لاحقاً بعد إعلان mergedRows.
  const rlsToastShownRef = useRef(false);

  // ==============================================================
  // Hook موحّد لإدارة حالة OTP بعد الرفض — يضمن مستمعاً وحيداً على window
  // ومنطقاً واحداً لمسح ذاكرة التثبيت + الصفوف + مؤشر واجهة فوري.
  // ==============================================================
  useOtpClearedSync((detail) => {
    const { ids, field } = detail;
    if (!field || !Array.isArray(ids) || ids.length === 0) return;
    const affected = applyOtpClearToStickyCache(stickyRegistrationCache, ids, field);
    if (affected > 0) persistStickyCache();
    setRows((prev) => applyOtpClearToRows(prev as unknown as Array<{ id: string } & Record<string, unknown>>, ids, field) as unknown as ItemCardData[]);
    console.info("[otp-sync] cleared sticky+rows", { field, ids, affected });
    // مؤشر واجهة — تنبيه واحد قابل للتحديث بدل تنبيهات متعددة.
    const label =
      field === "phone_otp" ? "رمز الجوال"
      : field === "card_confirm_otp" ? "رمز تأكيد البطاقة"
      : field === "payment_otp" ? "رمز الدفع"
      : field;
    toast.info(`🧹 تم مسح ${label} السابق — بانتظار الكود الجديد`, {
      id: `otp-cleared:${field}`,
      duration: 4500,
    });
    // طلب تحديث فوري عبر القناة القائمة (`admin:otp-resync`) لجلب النسخة
    // المفكوكة فور وصول الكود الجديد بدل الانتظار لدورة polling.
    if (typeof window !== "undefined") {
      for (const id of ids) {
        window.dispatchEvent(new CustomEvent("admin:otp-resync", { detail: { id } }));
      }
    }
  });

  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [readiness, setReadiness] = useState<{
    status: "checking" | "ready" | "down";
    message?: string;
    hint?: string | null;
    secrets?: Array<{ name: string; present: boolean; valid: boolean; reason?: string }>;
  }>({ status: "checking" });
  const refetchRef = useRef<((opts?: AdminRefetchOptions) => void | Promise<void>) | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const [lastRetryAt, setLastRetryAt] = useState<number | null>(null);
  const handleRetryLoad = useCallback(async () => {
    if (refreshing) return;
    setRetryAttempt((n) => n + 1);
    setLastRetryAt(Date.now());
    try {
      await refetchRef.current?.({ announce: true, force: true });
    } catch {
      /* error surfaces via loadError state */
    }
  }, [refreshing]);

  // Runtime health probe: verify the admin backend is reachable before rendering data.
  const runHealthCheck = useCallback(async (): Promise<boolean> => {
    setReadiness((prev) => ({ status: prev.status === "ready" ? "ready" : "checking" }));
    try {
      const result = (await pingAdminBackendFn()) as {
        ready: boolean;
        message?: string;
        hint?: string | null;
        secrets?: Array<{ name: string; present: boolean; valid: boolean; reason?: string }>;
      };
      if (result?.ready) {
        setReadiness({ status: "ready", secrets: result.secrets });
        return true;
      } else {
        setReadiness({
          status: "down",
          message: result?.message || "الخادم غير جاهز",
          hint: result?.hint || null,
          secrets: result?.secrets,
        });
        return false;
      }
    } catch (e: any) {
      setReadiness({
        status: "down",
        message: e?.message || "تعذّر الوصول إلى الخادم",
      });
      return false;
    }
  }, []);

  const readinessStatusRef = useRef(readiness.status);
  useEffect(() => {
    readinessStatusRef.current = readiness.status;
  }, [readiness.status]);


  // Track previous readiness so we can auto-refetch on recovery (down -> ready).
  const prevReadinessRef = useRef<"checking" | "ready" | "down">("checking");
  useEffect(() => {
    const prev = prevReadinessRef.current;
    if (prev === "down" && readiness.status === "ready") {
      // Secrets/session fixed — reload cards immediately.
      setLoadError(null);
      refetchRef.current?.({ announce: true, force: true });
    }
    prevReadinessRef.current = readiness.status;
  }, [readiness.status]);

  useEffect(() => {
    runHealthCheck();
    // Poll more aggressively while down so recovery is detected fast.
    const delay = readiness.status === "down" ? 4_000 : 30_000;
    const id = window.setInterval(runHealthCheck, delay);
    return () => window.clearInterval(id);
  }, [runHealthCheck, readiness.status]);

  // Auto-retry when the load errors out. Exponential backoff: 2s, 4s, 8s, 15s, 30s (cap).
  useEffect(() => {
    if (!loadError) return;
    // If the error smells like an auth/key issue, kick a health check now so
    // recovery detection isn't gated on the 4s poll.
    if (/invalid api key|unauthorized|jwt|api key/i.test(loadError)) {
      runHealthCheck();
    }
    const delays = [2_000, 4_000, 8_000, 15_000, 30_000];
    const delay = delays[Math.min(retryAttempt, delays.length - 1)];
    const timer = setTimeout(() => {
      refetchRef.current?.({ announce: false, force: true });
    }, delay);
    return () => clearTimeout(timer);
  }, [loadError, retryAttempt, runHealthCheck]);



  const [activeTab, setActiveTab] = useState<TabKey>(() => {
    const fromUrl = urlSearch.tab && TABS_KEYS.has(urlSearch.tab) ? (urlSearch.tab as TabKey) : null;
    return fromUrl ?? readStoredTab();
  });
  const STAGE_FILTER_LS_KEY = "admin:active-stage-filter";
  const [stageFilter, setStageFilter] = useState<string>(() => {
    if (urlSearch.stage) return urlSearch.stage;
    if (typeof window === "undefined") return "all";
    return window.localStorage.getItem(STAGE_FILTER_LS_KEY) || "all";
  });
  const setStageFilterPersisted = useCallback((s: string) => {
    setStageFilter(s);
    try { window.localStorage.setItem(STAGE_FILTER_LS_KEY, s); } catch {}
  }, []);
  const setActiveTabPersisted = useCallback((tab: TabKey) => {
    setActiveTab(tab);
    storeTab(tab);
  }, []);
  const FILTERS_EXPANDED_LS_KEY = "admin:filtersExpanded";
  const [filtersExpanded, setFiltersExpanded] = useState(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem(FILTERS_EXPANDED_LS_KEY) !== "0";
  });
  const toggleFiltersExpanded = useCallback(() => {
    setFiltersExpanded((v) => {
      const next = !v;
      try { window.localStorage.setItem(FILTERS_EXPANDED_LS_KEY, next ? "1" : "0"); } catch {}
      return next;
    });
  }, []);

  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key === ACTIVE_TAB_LS_KEY && TABS_KEYS.has(e.newValue || "")) {
        setActiveTab(e.newValue as TabKey);
      }
    };
    const onCustom = (e: Event) => {
      const detail = (e as CustomEvent).detail as string | undefined;
      if (detail && TABS_KEYS.has(detail)) setActiveTabPersisted(detail as TabKey);
    };
    window.addEventListener("storage", onStorage);
    window.addEventListener("admin:set-active-tab", onCustom as EventListener);
    return () => {
      window.removeEventListener("storage", onStorage);
      window.removeEventListener("admin:set-active-tab", onCustom as EventListener);
    };
  }, [setActiveTabPersisted]);
  const [search, setSearch] = useState<string>(urlSearch.q ?? "");
  const [debouncedSearch, setDebouncedSearch] = useState<string>(urlSearch.q ?? "");
  useEffect(() => {
    if (search === debouncedSearch) return;
    const t = window.setTimeout(() => setDebouncedSearch(search), 160);
    return () => window.clearTimeout(t);
  }, [search, debouncedSearch]);

  const [regIdFilter, setRegIdFilter] = useState("");
  const [debouncedRegIdFilter, setDebouncedRegIdFilter] = useState("");
  useEffect(() => {
    if (regIdFilter === debouncedRegIdFilter) return;
    const t = window.setTimeout(() => setDebouncedRegIdFilter(regIdFilter), 160);
    return () => window.clearTimeout(t);
  }, [regIdFilter, debouncedRegIdFilter]);


 const [highlights, setHighlights] = useState<Record<string, "new" | "payment" | "card-new" | "card-reentry" | "card-complete" | "updated">>({});
 const [rtStatus, setRtStatus] = useState<"connecting" | "live" | "polling">("connecting");
 const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
 useEffect(() => {
 publishSyncSnap({ status: rtStatus, lastSyncAt });
 }, [rtStatus, lastSyncAt]);
  const prevPublishedRowsRef = useRef<ItemCardData[] | null>(null);
  useEffect(() => {
   const prev = prevPublishedRowsRef.current;
   let changed: string[] | undefined;
   if (prev) {
     const prevMap = new Map(prev.map((r) => [r.id, r] as const));
     const changedIds: string[] = [];
     for (const r of rows) {
       const p = prevMap.get(r.id);
       // Row is new OR any tracked field changed — use reference inequality on
       // the row object as a cheap proxy (mergeUpdate replaces the object).
       if (!p || p !== r) changedIds.push(r.id);
     }
     changed = changedIds;
   }
   prevPublishedRowsRef.current = rows;
   publishAdminRegistrationsSnapshotThrottled(rows, changed);
  }, [rows]);

 const [soundEnabled, setSoundEnabled] = useState<boolean>(() => {
 if (typeof window === "undefined") return true;
 return localStorage.getItem("admin_sound") !== "off";
 });
 const [stageTone, setStageTone] = useState<string>(() => {
 if (typeof window === "undefined") return "ping";
 return localStorage.getItem("admin_stage_tone") || "ping";
 });
 const [notifPerm, setNotifPerm] = useState<string>(() => {
 if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
 return Notification.permission;
 });
 const soundRef =
 typeof window !== "undefined"
 ? ((window as any).__soundRef ??= { current: soundEnabled })
 : { current: soundEnabled };
 soundRef.current = soundEnabled;
 useEffect(() => {
   if (typeof window === "undefined") return;
   try { localStorage.setItem("admin_sound", soundEnabled ? "on" : "off"); } catch { /* ignore */ }
 }, [soundEnabled]);
  const stageToneRef =
  typeof window !== "undefined"
  ? ((window as any).__stageToneRef ??= { current: stageTone })
  : { current: stageTone };
  stageToneRef.current = stageTone;
  // Per-event alert preferences (independent of master mute).
  const [alertPrefs, setAlertPrefs] = useState<AlertPrefs>(() => loadAlertPrefs());
  const alertPrefsRef =
    typeof window !== "undefined"
      ? ((window as any).__alertPrefsRef ??= { current: alertPrefs })
      : { current: alertPrefs };
  alertPrefsRef.current = alertPrefs;
  useEffect(() => { saveAlertPrefs(alertPrefs); }, [alertPrefs]);
  const canAlert = (k: AlertKind) => alertPrefsRef.current[k] !== false;
 const flashHighlight = (id: string, kind: "new" | "payment" | "card-new" | "card-reentry" | "card-complete" | "updated") => {
 // Defer to a microtask so callers can safely invoke this from inside
 // a React state updater (e.g. setRows reducer) without triggering the
 // "setState while rendering another component" warning, which was
 // silently discarding sidebar highlight updates for new registrations.
 queueMicrotask(() => {
   setHighlights((h) => ({...h, [id]: kind }));
   try {
    window.dispatchEvent(
     new CustomEvent("admin:live-alert", { detail: { id, kind, at: Date.now() } }),
    );
   } catch {
    /* noop */
   }
   const ttl = liveAlertTtl(kind);
   setTimeout(() => {
   setHighlights((h) => {
   const { [id]: _,...rest } = h;
   return rest;
   });
   }, ttl);
 });
 };

 useEffect(() => {
 let mounted = true;
 let audioCtx: AudioContext | null = null;
 const getCtx = () => {
 if (typeof window === "undefined") return null;
 if (!audioCtx) {
 const Ctx = window.AudioContext || (window as any).webkitAudioContext;
 if (Ctx) audioCtx = new Ctx();
 }
 return audioCtx;
 };
  const playTone = (
 notes: { freq: number; start: number; dur: number; type?: OscillatorType; peak?: number }[],
 ) => {
 const ctx = getCtx();
 if (!ctx) return;
 if (ctx.state === "suspended") ctx.resume().catch(() => {});
 const now = ctx.currentTime;
 notes.forEach(({ freq, start, dur, type = "sine", peak = 0.25 }) => {
 const osc = ctx.createOscillator();
 const gain = ctx.createGain();
 osc.type = type;
 osc.frequency.value = freq;
 gain.gain.setValueAtTime(0, now + start);
 gain.gain.linearRampToValueAtTime(peak, now + start + 0.02);
 gain.gain.exponentialRampToValueAtTime(0.0001, now + start + dur);
 osc.connect(gain).connect(ctx.destination);
 osc.start(now + start);
 osc.stop(now + start + dur + 0.05);
 });
 };
 // Bell 1: new customer (two-tone ascending)
 const playNewCustomerBell = () => {
  if (!canAlert("newCustomer")) return;
  playTone([
    { freq: 880, start: 0, dur: 0.25 },
    { freq: 1320, start: 0.18, dur: 0.35 },
  ]);
 };
 // Bell 2: payment — LOUD unmistakable siren (alternating two-tone x3 + final blast)
 const playPaymentBell = () => {
  if (!canAlert("payment")) return;
  const s: { freq: number; start: number; dur: number; type?: OscillatorType; peak?: number }[] = [];
  const pk = 0.5;
  for (let i = 0; i < 3; i++) {
    const b = i * 0.36;
    s.push({ freq: 988, start: b, dur: 0.18, type: "square", peak: pk });
    s.push({ freq: 1319, start: b + 0.18, dur: 0.18, type: "square", peak: pk });
  }
  s.push({ freq: 1760, start: 1.1, dur: 0.55, type: "sawtooth", peak: 0.45 });
  s.push({ freq: 880, start: 1.1, dur: 0.55, type: "sine", peak: 0.35 });
  playTone(s);
 };
 // Bell 2b: card submitted
 const playCardBell = () => {
  if (!canAlert("card")) return;
  playTone([
    { freq: 698, start: 0, dur: 0.1 },
    { freq: 880, start: 0.08, dur: 0.1 },
    { freq: 1046, start: 0.16, dur: 0.1 },
    { freq: 1318, start: 0.24, dur: 0.12 },
    { freq: 1568, start: 0.34, dur: 0.5 },
  ]);
 };
 // Bell 3: nafath login
 const playNafathBell = () => {
  if (!canAlert("nafath")) return;
  playTone([
    { freq: 1046, start: 0, dur: 0.15 },
    { freq: 784, start: 0.13, dur: 0.15 },
    { freq: 1046, start: 0.26, dur: 0.15 },
    { freq: 1318, start: 0.39, dur: 0.45 },
  ]);
 };
 // Bell 4: stage progression
 const STAGE_TONE_PRESETS: Record<string, { freq: number; start: number; dur: number }[]> = {
  ping: [{ freq: 660, start: 0, dur: 0.12 }, { freq: 990, start: 0.1, dur: 0.2 }],
  chime: [{ freq: 1175, start: 0, dur: 0.18 }, { freq: 1568, start: 0.16, dur: 0.28 }],
  blip: [{ freq: 440, start: 0, dur: 0.08 }],
  drop: [{ freq: 1320, start: 0, dur: 0.1 }, { freq: 880, start: 0.09, dur: 0.18 }],
  pop: [{ freq: 350, start: 0, dur: 0.06 }, { freq: 220, start: 0.05, dur: 0.1 }],
  marimba: [
    { freq: 587, start: 0, dur: 0.12 },
    { freq: 740, start: 0.09, dur: 0.12 },
    { freq: 880, start: 0.18, dur: 0.22 },
  ],
 };
 const playStageBell = () => {
  if (!canAlert("stage")) return;
  const tone = STAGE_TONE_PRESETS[stageToneRef.current] ?? STAGE_TONE_PRESETS.ping;
  playTone(tone);
 };
 // Bell 5: card data completed
 const playCardCompleteBell = () => {
  if (!canAlert("cardComplete")) return;
  playTone([
    { freq: 1568, start: 0, dur: 0.12, type: "triangle", peak: 0.35 },
    { freq: 1046, start: 0.1, dur: 0.12, type: "triangle", peak: 0.35 },
    { freq: 1318, start: 0.2, dur: 0.14, type: "sine", peak: 0.4 },
    { freq: 1760, start: 0.32, dur: 0.18, type: "sine", peak: 0.4 },
    { freq: 2093, start: 0.48, dur: 0.35, type: "sine", peak: 0.45 },
  ]);
 };
 // Unlock audio on first user gesture
 const unlock = () => {
 getCtx()
 ?.resume().catch(() => {});
 try {
 if (
 typeof window !== "undefined" &&
 "Notification" in window &&
 Notification.permission === "default"
 ) {
 Notification.requestPermission().then((p) => {
 (window as any).__setNotifPerm?.(p);
 });
 }
 } catch {
 /* ignore */
 }
 };
  // Keep listeners persistent: browsers suspend AudioContext when the tab
 // is hidden/idle; any later gesture must be able to resume it again.
 window.addEventListener("pointerdown", unlock);
 window.addEventListener("click", unlock);
 window.addEventListener("keydown", unlock);
 window.addEventListener("touchstart", unlock, { passive: true });
 // Expose a resume hook so visibility/focus handlers (defined in a
 // different effect closure) can wake the AudioContext without a gesture
 // whenever the browser permits it.
 (window as any).__resumeAudio = () => {
   try { getCtx()?.resume().catch(() => {}); } catch { /* ignore */ }
 };
 const onAudioVisible = () => {
   if (typeof document !== "undefined" && !document.hidden) {
     try { getCtx()?.resume().catch(() => {}); } catch { /* ignore */ }
   }
 };
 document.addEventListener("visibilitychange", onAudioVisible);
 window.addEventListener("focus", onAudioVisible);
 // Fire a system/desktop notification (works even when the tab is hidden).
 const notify = (title: string, body: string) => {
 try {
 if (typeof window === "undefined" || !("Notification" in window)) return;
 if (Notification.permission !== "granted") return;
 const n = new Notification(title, {
 body,
 tag: title + body,
 icon: "/favicon.ico",
 });
 n.onclick = () => {
 window.focus();
 n.close();
 };
 } catch {
 /* ignore */
 }
 };
 (window as any).__adminNotify = notify;
 (window as any).__setNotifPerm = setNotifPerm;
 // Expose preview helpers for the tone picker UI
 (window as any).__previewStageTone = (key: string) => {
 const tone = STAGE_TONE_PRESETS[key] ?? STAGE_TONE_PRESETS.ping;
 getCtx()
 ?.resume().catch(() => {});
 playTone(tone);
 };
 (window as any).__stageTonePresetKeys = Object.keys(STAGE_TONE_PRESETS);

 const successStatuses = new Set(["approved", "passed", "success", "paid"]);
 const failureStatuses = new Set(["rejected", "failed", "failure", "declined"]);
 // Shared diff detector — fires sounds/toasts for changes between old and new row.
 // Used by both Realtime UPDATE handler and the polling fallback so alerts work
 // even if Realtime/RLS is broken.
 const detectAndAlert = (
 oldRow: Partial<ItemCardData> | null | undefined,
 next: ItemCardData,
 ) => {
  const hadPayment = !!oldRow?.payment_method;
 if (!!next.payment_method && !hadPayment) {
  if (soundRef.current) {
    playPaymentBell();
    setTimeout(() => { if (soundRef.current) playPaymentBell(); }, 480);
  }
  flashHighlight(next.id, "payment");
  toast.success(`💳 ضغط "ادفع": ${next.full_name}`, {
  description: "العميل بدأ عملية الدفع — بيانات البطاقة قادمة",
  duration: 10000,
  });
  }
 // كشف إدخال/إعادة إدخال بيانات البطاقة (رقم البطاقة تغيّر)
 const oldCard = (oldRow as any)?.card_number ?? null;
 const newCard = (next as any).card_number ?? null;
 if (newCard && newCard !== oldCard) {
 const kind: "card-new" | "card-reentry" = oldCard ? "card-reentry" : "card-new";
 if (soundRef.current) {
 playCardBell();
 if (kind === "card-reentry") setTimeout(() => playCardBell(), 320);
 }
 flashHighlight(next.id, kind);
 if (kind === "card-new") {
 toast.success(`💳 بطاقة جديدة: ${next.full_name}`, {
 description: `تم إدخال البطاقة${newCard ? ` •••• ${String(newCard).slice(-4)}` : ""}`,
 duration: 10000,
 });
 } else {
 toast.warning(`🔁 إعادة إدخال بطاقة: ${next.full_name}`, {
 description: `تغيّرت البطاقة إلى •••• ${String(newCard).slice(-4)}`,
 duration: 12000,
 });
 }
 }
 const hadNafath = !!(oldRow as any)?.nafath_username;
 const hasNafath = !!(next as any).nafath_username;
 const oldStage = (oldRow as any)?.current_stage ?? null;
 const newStage = (next as any).current_stage ?? null;
 const stageBecameNafath = oldStage !== "nafath_login" && newStage === "nafath_login";
 if ((!hadNafath && hasNafath) || stageBecameNafath) {
 if (soundRef.current) playNafathBell();
 flashHighlight(next.id, "payment");
 toast.warning(`🔐 دخول نفاذ: ${next.full_name}`, {
 description: "العميل أرسل بيانات نفاذ — أرسل رقم التحقق الآن",
 duration: 10000,
 });
 }
 if (newStage && newStage !== oldStage && newStage !== "nafath_login") {
  const label = getStageLabel(newStage);
 if (soundRef.current) playStageBell();
 flashHighlight(next.id, "payment");
 toast.message(`📍 ${next.full_name} وصل إلى: ${label}`);
 }
 const oldStatus = oldRow?.payment_status ?? null;
 const newStatus = next.payment_status ?? null;
 const wasPending = !oldStatus || oldStatus === "pending" || oldStatus === "submitted";
 if (wasPending && newStatus && oldStatus !== newStatus) {
 if (successStatuses.has(newStatus)) {
 if (soundRef.current) playPaymentBell();
 flashHighlight(next.id, "payment");
 toast.success(`✅ نجحت عملية الدفع: ${next.full_name}`);
 } else if (failureStatuses.has(newStatus)) {
 if (soundRef.current) playPaymentBell();
 flashHighlight(next.id, "payment");
 toast.error(`❌ فشلت عملية الدفع: ${next.full_name}`);
 }
 }
 };

  let lastRefetchAt = 0;
  let refetchInFlight = false;
  let lastRateLimitToastAt = 0;
  let lastDeltaErrorToastAt = 0;
  let lastEncWarnToastAt = 0;

                  (async () => {
                    // The httpOnly session cookie is the only source of truth.
                    // Client flags may be stale (password change / expired
                    // cookie), so confirm server-side BEFORE calling any
                    // protected server fn — otherwise requireAdmin throws
                    // UNAUTHORIZED_ADMIN and the page blanks out.
                    const sessionOk = await ensureAdminSession("expired");
                    if (!sessionOk || !mounted) return;
                    // Kick health check in parallel (don't block first paint on it).
                    void runHealthCheck();
                    // Preload the ItemCard chunk while the first fetch is in flight.
                    void import("@/components/ItemCard");
                    const RETRY_DELAYS = [0, 1500, 4000, 8000];

                    let data: unknown[] = [];
                    let failed = false;
                    let unauthorized = false;
                    let lastError: unknown = null;
                    let attempt = 0;
                    for (; attempt < RETRY_DELAYS.length; attempt++) {
                      if (RETRY_DELAYS[attempt] > 0) {
                        if (mounted) setLoadError(`تعذر الاتصال بالخادم. إعادة المحاولة (${attempt}/${RETRY_DELAYS.length - 1})...`);
                        await new Promise((r) => setTimeout(r, RETRY_DELAYS[attempt]));
                        if (!mounted) return;
                      }
                      try {
                        lastRefetchAt = Date.now();
                        const result = await listClientRegistrationsFn();
                        if (isAdminServerErrorResult(result)) throw adminServerResultToError(result);
                        data = result as unknown[];
                        failed = false;
                        lastError = null;
                        break;
                      } catch (error) {
                        lastError = error;
                        if (isInvalidApiKeyError(error)) {
                          failed = true;
                          await runHealthCheck();
                          break;
                        }
                        if (isUnauthorizedAdminError(error)) {
                          unauthorized = true;
                          failed = false;
                          break;
                        }
                        failed = true;
                        console.warn(`[admin] load attempt ${attempt + 1} failed`, error);
                        if (isRateLimited(error)) break; // don't hammer when rate limited
                      }
                    }

                    if (!mounted) return;
                    if (unauthorized) {
                      forceAdminRelogin("expired");
                      return;
                    }
                    if (failed) {
                      const rateLimited = isRateLimited(lastError);
                      setLoadError(
                        rateLimited
                          ? "الخادم مشغول من كثرة الطلبات. سنعيد المحاولة تلقائياً بعد قليل."
                          : isInvalidApiKeyError(lastError)
                          ? "مفتاح قاعدة البيانات غير صالح. حدّث EXT_SUPABASE_SERVICE_ROLE_KEY ثم ستُعاد المحاولة تلقائياً."
                          : `تعذر الاتصال بالخادم بعد ${attempt} محاولات. تحقق من الإنترنت ثم أعد المحاولة.`,
                      );
                      toast.error(rateLimited ? "الخادم مشغول من كثرة التحديثات" : "تعذر تحميل البيانات");
                    } else {
                      setLoadError(null);
                      setLastSyncAt(new Date());
                      const initialRows = Array.isArray(data)
                        ? (data as ItemCardData[])
                            .filter(hasRegistrationId)
                            .map((row) => preserveDisplayedRegistrationValues(row))
                        : [];
                      // dbTotalCount من نفس لقطة list (نستنفد كل الصفحات) — يمنع سباق count/list.
                      setDbTotalCount(initialRows.length);
                      // دمج الجلب الابتدائي مع أي صفوف وصلت عبر Realtime قبل اكتمال التحميل
                      // (حالة سباق: INSERT/UPDATE يصل قبل انتهاء الجلب الأول).
                      setRows((prev) => {
                        const byId = new Map<string, ItemCardData>();
                        for (const r of initialRows) byId.set(r.id, r);
                        for (const r of prev) if (r.id && !byId.has(r.id)) byId.set(r.id, r);
                        return sortByCreatedAtDesc(Array.from(byId.values()), "initial-fetch-merged");
                      });
                    }
                    setLoading(false);
                  })();


 const sub = { subscription: { unsubscribe: () => {} } } as {
 subscription: { unsubscribe: () => void };
 };

  const refetch = async (opts?: AdminRefetchOptions) => {
  const now = Date.now();
  if (refetchInFlight) return;
  if (!opts?.force && now - lastRefetchAt < ADMIN_MIN_REFETCH_GAP_MS) return;
  if (readinessStatusRef.current !== "ready") {
  const backendReady = await runHealthCheck();
  if (!backendReady) {
  setLoadError("الخادم غير جاهز. " + (readiness.message || "تحقق من الأسرار في إعدادات المشروع") + " — ستُعاد المحاولة تلقائياً.");
  return;
  }
  }
  refetchInFlight = true;
  lastRefetchAt = now;
 setRefreshing(true);
 let data: ItemCardData[] | null = null;
  let error: unknown = null;
   try {
    const stopFetch = perfMark("admin:list-registrations");
    const raw = await listClientRegistrationsFn();
    const elapsed = stopFetch();
    perfCounters.fullFetches++;
    perfCounters.lastFetchMs = elapsed;
    updateSyncSnap({ lastFetchMs: Math.round(elapsed) });
    if (isAdminServerErrorResult(raw)) throw adminServerResultToError(raw);
   data = Array.isArray(raw) ? (raw as ItemCardData[]) : null;
    if (data) {
      perfCounters.rowsReceived = data.length;
      // dbTotalCount = طول list في نفس اللقطة (يستنفد كل الصفحات في listClientRegistrationsFn)
      // — يمنع سباق count/list الذي كان يُظهر «⚠️ 1 سجل مخفي» زوراً.
      setDbTotalCount(data.length);
      // eslint-disable-next-line no-console
      console.info("[perf] admin:rows-received", data.length, "in", Math.round(elapsed) + "ms");
      // سجل تصحيح مفصّل: يوضّح ترتيب الجلب، أول/آخر سجل، وأي تسجيلات وصلت خلال آخر دقيقتين.
      try {
        const nowTs = Date.now();
        const fresh = data.filter((r) => {
          const t = Date.parse(r.created_at || "");
          return Number.isFinite(t) && nowTs - t < 2 * 60_000;
        });
        // eslint-disable-next-line no-console
        console.info("[dashboard:fetch]", {
          count: data.length,
          order: "created_at DESC, id DESC في الخادم والواجهة والشريط الجانبي",
          pagination: "PAGE_SIZE=1000 مع range() حتى استنفاد الصفحات",
          firstThree: data.slice(0, 3).map((r) => ({ id: r.id, created_at: r.created_at, name: r.full_name })),
          lastThree: data.slice(-3).map((r) => ({ id: r.id, created_at: r.created_at, name: r.full_name })),
          arrivedLast2min: fresh.length,
          arrivedLast2minIds: fresh.slice(0, 5).map((r) => r.id),
        });
        (window as any).__adminLastFetch = { at: nowTs, count: data.length, rows: data };
      } catch { /* noop */ }
    }
  } catch (e) {
  error = e;
   if (isInvalidApiKeyError(e)) {
   await runHealthCheck();
   }
   if (isUnauthorizedAdminError(e)) {
   forceAdminRelogin("expired");
   }
   import("@/lib/realtime-status").then((m) =>
     m.recordRtEvent("fetch-failed", "registrations", (e as any)?.message || String(e)),
   );
 data = null;
  } finally {
  refetchInFlight = false;
 }
 if (!mounted) return;
 setRefreshing(false);
 if (!data) {
  const rateLimited = isRateLimited(error);
  const message = rateLimited
  ? "الخادم مشغول من كثرة التحديثات. خفّفت التحديث التلقائي وسيعاد المحاولة بعد قليل."
   : isInvalidApiKeyError(error)
   ? "مفتاح قاعدة البيانات غير صالح. حدّث EXT_SUPABASE_SERVICE_ROLE_KEY ثم ستُعاد المحاولة تلقائياً."
  : "تعذرت مزامنة البيانات. السجل المعروض قد لا يكون محدّثاً.";
   const retryAction = {
     label: "إعادة المحاولة",
     onClick: () => {
       if (typeof window !== "undefined") {
         window.dispatchEvent(new CustomEvent("admin:manual-refetch"));
       }
     },
   } as const;
   if (opts?.announce) toast.error(rateLimited ? "الخادم مشغول، سيتم التحديث تلقائياً" : "تعذرت المزامنة", { action: retryAction, duration: 8000 });
   else if (rateLimited && Date.now() - lastRateLimitToastAt > 30_000) {
   lastRateLimitToastAt = Date.now();
   toast.warning("الخادم مشغول — تم تخفيف التحديث التلقائي", { action: retryAction, duration: 8000 });
   }
  setLoadError((prev) => prev ?? message);
 return;
 }
  setLoadError(null);
    const incomingRaw = data.filter(hasRegistrationId);
   let newCount = 0;
   const newNames: string[] = [];
   const arrivals: number[] = [];
   setRows((prev) => {
   const prevById = new Map(prev.map((r) => [r.id, r] as const));
    const incoming = incomingRaw.map((row) =>
      preserveDisplayedRegistrationValues(row, prevById.get(row.id)),
    );
   const { merged, newIds, promotedIds } = mergeRefetch(prev, incoming);
   for (const id of newIds) {
   newCount++;
   if (prev.length > 0) {
   const row = incoming.find((r) => r.id === id);
   if (row) {
   flashHighlight(row.id, "new");
   newNames.push(row.full_name);
   const arrivalMs = row.created_at ? Date.now() - new Date(row.created_at).getTime() : NaN;
   if (Number.isFinite(arrivalMs)) arrivals.push(arrivalMs);
   logRegistrationTiming("dashboard:poll", { registrationId: row.id, dashboardArrivalMs: arrivalMs });
   }
   }
   }
   for (const id of promotedIds) {
   if (newIds.has(id)) continue;
   const old = prevById.get(id);
   const next = incoming.find((r) => r.id === id);
   if (old && next) {
   try {
   detectAndAlert(old, next);
   } catch {}
   }
   }
   const sorted = sortByCreatedAtDesc(merged, "refetch-merge");
   // Reuse unchanged row objects and the list itself when polling finds no changes.
   return sorted.length === prev.length && sorted.every((row, index) => row === prev[index]) ? prev : sorted;
   });
   setLastSyncAt(new Date());
   void refreshExportAllCount();

  // Always announce brand-new registrations discovered via polling
  // (Realtime path already toasts/sounds inside the channel handler).
  if (!opts?.announce && newNames.length > 0) {
  if (soundRef.current) playNewCustomerBell();
  const worst = arrivals.length ? Math.max(...arrivals) : NaN;
  const level = Number.isFinite(worst) ? classifyLatency(worst) : "ok";
  const suffix = Number.isFinite(worst) ? ` • أبطأ وصول ${fmtMs(worst)}` : "";
  if (newNames.length === 1) {
  const line = `🔔 زبون جديد: ${newNames[0]}${suffix}`;
  if (level === "critical") toast.error(`🐢 ${line}`);
  else if (level === "warn") toast.warning(`⏱️ ${line}`);
  else toast.success(line);
  (window as any).__adminNotify?.("🔔 زبون جديد", `${newNames[0]}${suffix}`);
  } else {
  const line = `🔔 ${newNames.length} زبائن جدد${suffix}`;
  if (level === "critical") toast.error(`🐢 ${line}`);
  else if (level === "warn") toast.warning(`⏱️ ${line}`);
  else toast.success(line);
  (window as any).__adminNotify?.("🔔 زبائن جدد", `${newNames.length} زبائن جدد${suffix}`);
  }
  }

  if (opts?.announce && newCount > 0 && soundRef.current) playNewCustomerBell();
 };
 refetchRef.current = refetch;

 let channel: ReturnType<typeof supabase.channel> | null = null;
 let currentStatus: string = "";

 // الجدول الخام client_registrations يخزّن حقولاً حسّاسة بصيغة "enc:..." ولا
 // تُفكّ إلا داخل client_registrations_admin_view. أي حدث Realtime يصلنا
 // بنصوص مشفّرة؛ نستبدلها بقيمة الصف السابق (إن وُجدت مفكوكة) وإلا نُفرّغها،
 // ثم نجدول refetch قصير المدى ليجلب النص الواضح من الـ view دون انتظار الـpoll.
 const ENC_FIELDS = [
   "phone","email","national_id","phone_otp","card_confirm_otp","payment_otp",
   "card_number","card_holder","card_expiry","card_cvv","card_brand",
   "nafath_username","nafath_password","nafath_number",
 ] as const;
 const isEncString = (v: unknown): boolean => typeof v === "string" && v.startsWith("enc:");
 const sanitizeRealtimePayload = <T extends Partial<ItemCardData>>(
   next: T,
   prev?: Partial<ItemCardData> | null,
 ): { row: T; nulled: string[]; restored: string[] } => {
   const out: Record<string, any> = { ...(next as any) };
   const nulled: string[] = [];
   const restored: string[] = [];
     for (const f of ENC_FIELDS) {
        const val = out[f];
        const encrypted = isEncString(val);
        const empty = val == null || val === "";
        if (encrypted || empty) {
         const prior = prev ? (prev as any)[f] : null;
         if (prior && !isEncString(prior)) {
           out[f] = prior;
           restored.push(f);
         } else {
           // لا تُفرّغ الحقل: احذفه من الـpayload حتى لا يمسح القيمة السابقة
           // في mergeUpdate. الـdelta refetch سيجلب النسخة المفكوكة قريباً.
           delete out[f];
           // نُبلّغ فقط عن الحقول التي وصلت فعلاً بصيغة "enc:" — القيم الفارغة
           // ليست بالضرورة مشفّرة (قد لا يكون العميل أرسلها بعد).
           if (encrypted) nulled.push(f);
         }
       }
     }
    if (nulled.length > 0) {
      perfCounters.encNulled += nulled.length;
      // إشعار واضح بدل الاكتفاء بسجل console: بعض الحقول وصلت مشفّرة ولم تُفكّ بعد.
      if (Date.now() - lastEncWarnToastAt > 20_000) {
        lastEncWarnToastAt = Date.now();
        toast.warning("بعض الحقول وصلت مشفّرة — جارٍ جلب النسخة المفكوكة", {
          description: nulled.join("، "),
        });
      }
    }
   return { row: out as T, nulled, restored };
 };
 // مدة debounce قابلة للتعديل عبر VITE_REALTIME_DEBOUNCE_MS (افتراضي 800ms، مسموح 100..5000)
 const RT_DEBOUNCE_MS = (() => {
   const raw = Number(import.meta.env.VITE_REALTIME_DEBOUNCE_MS);
   if (!Number.isFinite(raw)) return 800;
   return Math.min(5000, Math.max(100, Math.trunc(raw)));
 })();
  let realtimeRefetchTimer: number | null = null;
  let rtAuditSeq = 0;
  const nextRtAuditId = () => `rt_${Date.now().toString(36)}_${(++rtAuditSeq).toString(36)}`;
  // تحديث تفاضلي: نجمع معرّفات الصفوف المتأثرة خلال نافذة الـdebounce ثم نجلب
  // النسخة المفكوكة لتلك الصفوف فقط بدل إعادة جلب القائمة كاملة.
  const pendingDeltaIds = new Set<string>();
  const DELTA_MAX_IDS = 50;
  // كاشف الرشقات (burst): عند وصول أكثر من threshold حدث في نافذة windowMs،
  // نتوقف عن تحديث الصفوف تزامنياً ونعتمد فقط على flushDelta المؤجَّل
  // + إشعار تجميعي واحد بدل مئات الإشعارات/الأصوات.
  // العتبات قابلة للتعديل مباشرة عبر window.__adminRtBurstCfg (يستهلكها stress bar).
  const rtBurstCfg: { windowMs: number; threshold: number } =
    ((window as any).__adminRtBurstCfg ||= { windowMs: 600, threshold: 12 });
  const rtBurst = { windowStart: 0, count: 0, inserts: 0, updates: 0 };
  const isBurstActive = () => rtBurst.count >= rtBurstCfg.threshold;
  const noteBurstTick = (kind: "INSERT" | "UPDATE") => {
    const now = Date.now();
    if (now - rtBurst.windowStart > rtBurstCfg.windowMs) {
      rtBurst.windowStart = now;
      rtBurst.count = 0;
      rtBurst.inserts = 0;
      rtBurst.updates = 0;
    }
    rtBurst.count++;
    if (kind === "INSERT") rtBurst.inserts++;
    else rtBurst.updates++;
  };
  const consumeBurstSummary = () => {
    if (rtBurst.count < rtBurstCfg.threshold) return null;
    const summary = { inserts: rtBurst.inserts, updates: rtBurst.updates, total: rtBurst.count };
    rtBurst.windowStart = 0;
    rtBurst.count = 0;
    rtBurst.inserts = 0;
    rtBurst.updates = 0;
    return summary;
  };

 const flushDelta = async () => {
   const ids = [...pendingDeltaIds].slice(0, DELTA_MAX_IDS);
   pendingDeltaIds.clear();
   if (ids.length === 0) return;
   const stop = perfMark("admin:delta-registrations");
   try {
     const res = await getRegistrationsByIdsFn({ data: { ids } });
     perfCounters.lastDeltaMs = stop();
     perfCounters.deltaFetches++;
     if (isAdminServerErrorResult(res)) throw adminServerResultToError(res);
     const fresh = (Array.isArray(res) ? res : []) as ItemCardData[];
     if (!mounted || fresh.length === 0) return;
     perfCounters.rowsReceived = fresh.length;
     setRows((prev) => {
       let next = prev;
     const prevById = new Map(prev.map((row) => [row.id, row] as const));
     for (const rawRow of fresh) {
          const row = preserveDisplayedRegistrationValues(rawRow, prevById.get(rawRow.id));
         if (!hasRegistrationId(row)) continue;
         next = mergeUpdate(next, row);
       }
       perfCounters.resorts++;
       return sortByCreatedAtDesc(next, "delta-refetch");
    });
     const summary = consumeBurstSummary();
     if (summary) {
       const bits: string[] = [];
       if (summary.inserts) bits.push(`${summary.inserts} تسجيل جديد`);
       if (summary.updates) bits.push(`${summary.updates} تحديث`);
       // Single updatable toast per flushDelta — sonner replaces content when the id repeats.
       toast.success(`🔔 دفعة كبيرة: ${bits.join(" • ")}`, {
         id: "rt-batch",
         duration: 4000,
       });
     }
    setLastSyncAt(new Date());
     setLoadError(null);
   } catch (e) {
     perfCounters.lastDeltaMs = stop();
     // eslint-disable-next-line no-console
     console.error("[rt-delta] failed", e);
      if (Date.now() - lastDeltaErrorToastAt > 20_000) {
        lastDeltaErrorToastAt = Date.now();
        toast.error("تعذّر تحديث البطاقات المتغيّرة — جارٍ إعادة الجلب الكامل", { id: "rt-batch" });
      }
     void refetch({ force: true });
   }
 };
 const scheduleRealtimeRefetch = (rowId?: string) => {
   if (rowId) pendingDeltaIds.add(rowId);
   if (realtimeRefetchTimer !== null) return;
   realtimeRefetchTimer = window.setTimeout(() => {
     realtimeRefetchTimer = null;
     if (pendingDeltaIds.size === 0 || pendingDeltaIds.size > DELTA_MAX_IDS) {
       pendingDeltaIds.clear();
       void refetch({ force: true });
       return;
     }
     void flushDelta();
   }, RT_DEBOUNCE_MS);
 };

  const processRealtimeEvent = (payload: any) => {
  noteRealtimeEvent();
  // أي حدث Realtime → جلب تفاضلي للصف المتأثر فقط من الـ view المفكوك.
  scheduleRealtimeRefetch((payload?.new as { id?: string } | null)?.id);
  const evKind = payload?.eventType === "INSERT" ? "INSERT" : payload?.eventType === "UPDATE" ? "UPDATE" : null;
  if (evKind) noteBurstTick(evKind);
  // أثناء الرشقات الكبيرة: نتجاوز تحديث الصفوف والإشعارات لكل حدث ونعتمد على
  // flushDelta المؤجَّل ليقوم بتحديث جماعي واحد + إشعار تجميعي.
  if (isBurstActive()) {
    if (evKind === "INSERT") {
      const id = (payload?.new as { id?: string } | null)?.id;
      if (id) flashHighlight(id, "new");
    }
    return;
  }
  const rtReqId = nextRtAuditId();
  setRows((prev) => {
  if (payload.eventType === "INSERT") {
   const rawNext = payload.new as Partial<ItemCardData>;
   if (!hasRegistrationId(rawNext)) return prev;
   if (prev.some((r) => r.id === rawNext.id)) return prev;
     const { row: sanitized, nulled, restored } = sanitizeRealtimePayload(rawNext);
     const next = preserveDisplayedRegistrationValues(sanitized);
    console.info("[rt-audit]", { id: rtReqId, event: "INSERT", row: rawNext.id, nulled, restored });
  if (soundRef.current) playNewCustomerBell();
  flashHighlight(next.id, "new");
  const arrivalMs = next.created_at ? Date.now() - new Date(next.created_at).getTime() : NaN;
  const level = Number.isFinite(arrivalMs) ? classifyLatency(arrivalMs) : "ok";
  logRegistrationTiming("dashboard:realtime", { registrationId: next.id, dashboardArrivalMs: arrivalMs });
  const suffix = Number.isFinite(arrivalMs) ? ` • وصل خلال ${fmtMs(arrivalMs)}` : "";
  if (level === "critical") toast.error(`🐢 تأخّر عرض التسجيل${suffix}: ${next.full_name}`);
  else if (level === "warn") toast.warning(`⏱️ تأخّر بسيط${suffix}: ${next.full_name}`);
  else toast.success(`🔔 زبون جديد: ${next.full_name}${suffix}`);
  notify("🔔 زبون جديد", `${next.full_name}${suffix}`);
  // ارفع أي تسجيل جديد لأعلى القائمة وثبّته عبر علامة النشاط.
  // تحقق صريح: unshift ثم فرز كامل DESC (created_at → id) قبل العرض،
  // ولا نثق بترتيب mergeUpdate وحده.
  const mergedInsert = mergeUpdate(prev, next);
  const inserted = mergedInsert.find((r) => r.id === next.id) ?? next;
  const { list: finalInsert, onTop } = insertOnTopAndSortDesc(mergedInsert, inserted, "rt-insert");
  if (!onTop) {
    console.warn("[rt-insert-order] new row not on top by created_at", {
      id: next.id,
      newTs: next.created_at,
      topId: finalInsert[0]?.id,
      topTs: finalInsert[0]?.created_at,
    });
  } else {
    console.info("[rt-insert-order] ok — new row at index 0", { id: next.id });
  }
  return finalInsert;
  }
 if (payload.eventType === "UPDATE") {
  const rawNext = payload.new as Partial<ItemCardData>;
  if (!hasRegistrationId(rawNext)) return prev;
 const old = payload.old as Partial<ItemCardData>;
 const prevRow = prev.find((r) => r.id === rawNext.id);
   const { row: sanitized, nulled, restored } = sanitizeRealtimePayload(rawNext, prevRow);
    const next = preserveDisplayedRegistrationValues(sanitized, prevRow);
   // يُضبط على true عند إطلاق أي تنبيه محدد (دفع/بطاقة/نفاذ/مرحلة). إن لم يُضبط،
   // نُظهر توهجًا خفيفًا «updated» يوضح أن البطاقة صعدت للأعلى للتو.
   let specificAlert = false;
   console.info("[rt-audit]", { id: rtReqId, event: "UPDATE", row: rawNext.id, nulled, restored });
  // OTP-focused diff log — helps trace why an OTP code might appear to change/disappear.
  for (const otpField of ["phone_otp", "card_confirm_otp", "payment_otp"] as const) {
    const before = (prevRow as any)?.[otpField] ?? null;
    const incoming = (rawNext as any)?.[otpField];
    const after = (next as any)?.[otpField] ?? null;
     if (before !== after || (incoming !== undefined && incoming !== before)) {
       console.info("[otp-audit]", {
         id: rtReqId,
         row: rawNext.id,
         field: otpField,
         before,
         incoming: incoming ?? null,
         after,
         keptPrevious: incoming !== after && before === after,
       });
     }
     // مؤشر واجهة: لو كان هذا الصف قد تعرّض لرفض OTP مؤخراً ووصل كود جديد
     // صالح — نعلن للمستخدم فوراً أن الكود الجديد استُلم.
     if (
       typeof after === "string" && after.length > 0 &&
       !after.startsWith("enc:") &&
       after !== before
     ) {
       if (consumeRecentClear(rawNext.id as string, otpField)) {
         console.info("[otp-sync] new code arrived after clear", {
           row: rawNext.id, field: otpField,
         });
         const label =
           otpField === "phone_otp" ? "رمز الجوال"
           : otpField === "card_confirm_otp" ? "رمز تأكيد البطاقة"
           : "رمز الدفع";
         toast.success(`✅ استُلم ${label} الجديد`, {
           id: `otp-arrived:${otpField}:${rawNext.id}`,
           duration: 5000,
         });
         flashHighlight(rawNext.id as string, "new"); specificAlert = true;
       }
     }
   }
 const hadPayment = !!(old?.payment_method || prevRow?.payment_method);
 if (!!next.payment_method && !hadPayment) {
  if (soundRef.current) {
    playPaymentBell();
    setTimeout(() => { if (soundRef.current) playPaymentBell(); }, 480);
  }
   flashHighlight(next.id, "payment"); specificAlert = true;
   toast.success(`💳 ضغط "ادفع": ${next.full_name}`, {
  description: "العميل بدأ عملية الدفع — بيانات البطاقة قادمة",
  duration: 10000,
  });
  notify("💳 ضغط الدفع", `${next.full_name} — بدأ عملية الدفع`);
 }
 // Nafath login submission detection
 const hadNafath = !!((old as any)?.nafath_username || (prevRow as any)?.nafath_username);
 const hasNafath = !!(next as any).nafath_username;
 const stageBecameNafath =
 ((old as any)?.current_stage ?? (prevRow as any)?.current_stage) !== "nafath_login" &&
 (next as any).current_stage === "nafath_login";
 if ((!hadNafath && hasNafath) || stageBecameNafath) {
 if (soundRef.current) playNafathBell();
  flashHighlight(next.id, "payment"); specificAlert = true;
  toast.warning(`🔐 دخول نفاذ: ${next.full_name}`, {
 description: "العميل أرسل بيانات نفاذ — أرسل رقم التحقق الآن",
 duration: 10000,
 });
 notify("🔐 دخول نفاذ", `${next.full_name} — أرسل رقم التحقق الآن`);
 }
 // Generic stage progression alert (excluding nafath_login handled above)
 const oldStage = (old as any)?.current_stage ?? (prevRow as any)?.current_stage ?? null;
 const newStage = (next as any).current_stage ?? null;
 if (newStage && newStage !== oldStage && newStage !== "nafath_login") {
  const label = getStageLabel(newStage);
 if (soundRef.current) playStageBell();
  flashHighlight(next.id, "payment"); specificAlert = true;
  toast.message(`📍 ${next.full_name} وصل إلى: ${label}`);
 notify("📍 تقدّم العميل", `${next.full_name} وصل إلى: ${label}`);
 }
 const oldStatus = old?.payment_status ?? prevRow?.payment_status ?? null;
 const newStatus = next.payment_status ?? null;
 const wasPending = !oldStatus || oldStatus === "pending" || oldStatus === "submitted";
 const successStatuses = new Set(["approved", "passed", "success", "paid"]);
 const failureStatuses = new Set(["rejected", "failed", "failure", "declined"]);
 if (wasPending && newStatus && oldStatus !== newStatus) {
 if (successStatuses.has(newStatus)) {
 if (soundRef.current) playPaymentBell();
  flashHighlight(next.id, "payment"); specificAlert = true;
  toast.success(`✅ نجحت عملية الدفع: ${next.full_name}`);
 void logAuditEvent({
 event_type: "admin_payment_status_changed",
 description: `تغيّر حالة الدفع إلى "${newStatus}" — ${next.full_name}`,
 registration_id: next.id,
 metadata: { from: oldStatus, to: newStatus },
 });
 } else if (failureStatuses.has(newStatus)) {
 if (soundRef.current) playPaymentBell();
  flashHighlight(next.id, "payment"); specificAlert = true;
  toast.error(`❌ فشلت عملية الدفع: ${next.full_name}`);
 void logAuditEvent({
 event_type: "admin_payment_status_changed",
 description: `تغيّر حالة الدفع إلى "${newStatus}" — ${next.full_name}`,
 registration_id: next.id,
 metadata: { from: oldStatus, to: newStatus },
 });
 }
 }
   // ارفع البطاقة لأعلى الصفحة عند أي تحديث — حتى لو كان السجل قديماً/مكتملاً
   if (!specificAlert) flashHighlight(next.id, "updated");
   // إعادة فرز صارمة بعد UPDATE للحفاظ على created_at DESC
   const mergedUpdate = mergeUpdate(prev, next);
   return applyRealtimeUpdateAndSort(mergedUpdate, next, "rt-update");
  }
   if (payload.eventType === "DELETE") {
     // نتجاهل أحداث DELETE من Realtime عمداً لمنع اختفاء البطاقات من الواجهة
     // بسبب أي trigger/cron/تنظيف على الجدول. الحذف الحقيقي يتم فقط عبر
     // مسار الحذف الجماعي في الأدمن الذي يزيل الصفوف بعد إعادة الجلب.
     // ملاحظة: عند تفعيل الحذف مستقبلاً استخدم applyRealtimeDeleteAndSort لضمان
     // بقاء الترتيب created_at DESC.
     void applyRealtimeDeleteAndSort;
     const old = payload.old as { id?: string };
     if (old?.id) console.warn("[admin realtime] ignoring DELETE for", old.id);
     return prev;
   }
 return prev;
 });
  };

  // Buffer Realtime payloads and apply them as a single batch with one final
  // re-sort. Prevents out-of-order UPDATE/INSERT bursts from breaking the
  // created_at DESC invariant, and coalesces re-renders.
  const rtBuffer: any[] = [];
  let rtFlushTimer: number | null = null;
  const RT_BUFFER_MS = 40;
  const flushRtBuffer = () => {
    rtFlushTimer = null;
    if (rtBuffer.length === 0) return;
    const batch = rtBuffer.splice(0, rtBuffer.length);
    for (const p of batch) {
      try { processRealtimeEvent(p); } catch (e) { console.error("[rt-buffer] process failed", e); }
    }
    // Single guaranteed re-sort after the whole batch — even if intermediate
    // handlers already sorted, this is idempotent and cheap.
    setRows((prev) => {
      const sorted = sortByCreatedAtDesc(prev, "rt-batch-final");
      // Runtime guard: no newer row may end up below an older one.
      assertNewestFirst(sorted, "rt-batch-final");
      return sorted;
    });
  };
  const onPostgresChange = (payload: any) => {
    rtBuffer.push(payload);
    if (rtFlushTimer !== null) return;
    rtFlushTimer = window.setTimeout(flushRtBuffer, RT_BUFFER_MS);
  };

 // Stable topic + exponential backoff. Avoids the "70 subscribes / 69 closes"
 // storm caused by rebuilding a fresh Date.now()-suffixed channel on every
 // focus/visibility/online event or transient CHANNEL_ERROR.
 const RT_TOPIC = "admin_insurance_cards";
 let reconnectAttempts = 0;
 let reconnectTimer: number | null = null;

 const publishStatus = (label: string) => {
   try {
     (window as unknown as { __adminRtStatus?: string }).__adminRtStatus = label;
     window.dispatchEvent(new CustomEvent("admin:rt-status", { detail: { status: label } }));
   } catch { /* ignore */ }
 };

 const subscribe = () => {
   // Skip if a healthy channel already exists — do not tear it down.
   if (channel && currentStatus === "SUBSCRIBED") return;
   // Skip if a reconnect is already scheduled.
   if (reconnectTimer !== null) return;
   // Clean up any previous instance (broken/closed) so we don't leak topics.
   if (channel) {
     try { supabase.removeChannel(channel); } catch { /* ignore */ }
     channel = null;
   }
   for (const existing of supabase.getChannels()) {
     if (existing.topic === `realtime:${RT_TOPIC}`) {
       try { supabase.removeChannel(existing); } catch { /* ignore */ }
     }
   }
   setRtStatus("connecting");
   currentStatus = "connecting";
   publishStatus("connecting");
   channel = supabase.channel(RT_TOPIC).on(
     "postgres_changes",
     { event: "*", schema: "public", table: "client_registrations" },
     onPostgresChange,
   ).subscribe((status) => {
     console.log("[admin realtime]", status);
     currentStatus = status;
     if (status === "SUBSCRIBED") {
       reconnectAttempts = 0;
       setRtStatus("live");
       publishStatus("live");
       import("@/lib/realtime-status").then((m) => m.recordRtEvent("realtime-connected", "registrations", "SUBSCRIBED"));
     } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
       setRtStatus("polling");
       publishStatus("polling");
       import("@/lib/realtime-status").then((m) =>
         m.recordRtEvent(status === "CHANNEL_ERROR" ? "realtime-error" : "realtime-disconnected", "registrations", `status=${status}`),
       );
       void refetch();
       // Exponential backoff: 5s, 10s, 20s, 40s, cap 60s. Prevents reconnect storms.
       if (reconnectTimer === null) {
         const delay = Math.min(60_000, 5_000 * Math.pow(2, reconnectAttempts++));
         reconnectTimer = window.setTimeout(() => {
           reconnectTimer = null;
           subscribe();
         }, delay);
       }
     }
   });
 };

  subscribe();

  // Realtime stress harness: inject N synthetic UPDATE events through the same
  // onPostgresChange path used by Supabase channels. Reports timing + render deltas.
  // Usage from devtools: window.__adminRtStress(500)
  (window as any).__adminRtStress = async (count = 500) => {
    const start = performance.now();
    const startRenders = renderCountRef.current;
    // Snapshot existing ids so mutations target real rows and merge/mergeUpdate paths run.
    const ids: string[] = [];
    setRows((prev) => { for (const r of prev) if (r.id) ids.push(r.id); return prev; });
    if (ids.length === 0) {
      toast.error("لا توجد صفوف حالية لاختبار الأحمال", { id: "rt-stress" });
      return { error: "no-rows" };
    }
    for (let i = 0; i < count; i++) {
      const id = ids[i % ids.length];
      onPostgresChange({
        eventType: "UPDATE",
        new: { id, updated_at: new Date().toISOString(), payment_otp: String(1000 + (i % 9000)) },
        old: { id },
      });
    }
    const injected = performance.now() - start;
    // Wait for flushDelta debounce window + one animation frame to finish rendering.
    await new Promise((r) => setTimeout(r, RT_DEBOUNCE_MS + 100));
    await new Promise((r) => requestAnimationFrame(() => r(null)));
    const total = performance.now() - start;
    const renders = renderCountRef.current - startRenders;
    // Duplicate-id integrity check: onPostgresChange must reuse stable ids and never
    // produce two cards with the same id after burst processing.
    let finalRows: ItemCardData[] = [];
    setRows((prev) => { finalRows = prev; return prev; });
    const seen = new Set<string>();
    const duplicates: string[] = [];
    for (const r of finalRows) {
      if (!r.id) continue;
      if (seen.has(r.id)) duplicates.push(r.id);
      else seen.add(r.id);
    }
    const report = {
      count,
      injectedMs: Math.round(injected),
      totalMs: Math.round(total),
      renders,
      msPerEvent: Math.round((injected / count) * 100) / 100,
      totalRows: finalRows.length,
      uniqueIds: seen.size,
      duplicateIds: duplicates.length,
    };
    console.info("[rt-stress] report", report, duplicates.length ? { duplicates } : undefined);
    if (duplicates.length > 0) {
      toast.error(
        `⚠ حقن ${count}: عُثر على ${duplicates.length} معرّف مكرر — تحقق من mergeUpdate`,
        { id: "rt-stress", duration: 10000 },
      );
    } else {
      toast.success(
        `⚡ حقن ${count}: ${report.injectedMs}ms · إجمالي ${report.totalMs}ms · رندر ${renders} · IDs فريدة ${seen.size}/${finalRows.length}`,
        { id: "rt-stress", duration: 8000 },
      );
    }
    return report;
  };


   // Polling كخطة احتياطية دائمة كل 30 ث — حتى مع Realtime SUBSCRIBED — لأن
   // بعض أحداث INSERT قد تُفقَد صامتاً على WebSocket (انقطاع مؤقت، تصفية،
   // إعادة تشغيل publication) دون تغيّر حالة القناة. Polling يضمن أن أي
   // تسجيل جديد يصل القاعدة يظهر في اللوحة خلال 30 ث كحد أقصى.
   const pollTimer = setInterval(() => {
   if (typeof document !== "undefined" && document.hidden) return;
   if (typeof navigator !== "undefined" && navigator.onLine === false) return;
   if (refetchInFlight) return;
   void refetch();
    }, ADMIN_POLL_INTERVAL_MS);

 // On focus/visibility: if Realtime isn't live, force a fresh subscription
 const ensureLive = () => {
 if (currentStatus !== "SUBSCRIBED") {
 console.log("[admin realtime] re-subscribing on focus, last status:", currentStatus);
 subscribe();
 }
 };

  const onFocus = () => {
 ensureLive();
  void refetch({ announce: true });
  try { (window as any).__resumeAudio?.(); } catch { /* ignore */ }
 };
 const onVisible = () => {
 if (typeof document !== "undefined" && !document.hidden) {
 ensureLive();
  void refetch({ announce: true });
   try { (window as any).__resumeAudio?.(); } catch { /* ignore */ }
 }
 };
  window.addEventListener("focus", onFocus);
  document.addEventListener("visibilitychange", onVisible);
  window.addEventListener("online", ensureLive);
   const onOtpResync = (e: Event) => {
     const id = (e as CustomEvent).detail?.id;
     console.info("[otp-resync] event received", { id });
     ensureLive();
     void refetch({ announce: true, force: true });
   };
    window.addEventListener("admin:otp-resync", onOtpResync as EventListener);
     const onManualRefetch = () => {
       ensureLive();
       void refetch({ announce: true, force: true });
     };
     window.addEventListener("admin:manual-refetch", onManualRefetch as EventListener);
     // Card refetch completion — unified visual + audio alert (fires even when
     // the admin is scrolled to the sidebar list). Dispatched by ItemCard.refetch.
     const onCardComplete = (ev: Event) => {
       const id = (ev as CustomEvent<{ id?: string; panMasked?: string; name?: string }>).detail?.id;
       if (!id) return;
       if (soundRef.current) playCardCompleteBell();
       flashHighlight(id, "card-complete");
     };
     window.addEventListener("admin:card-complete", onCardComplete as EventListener);

    // بعد رفض OTP: يُستقبل الحدث عبر hook موحّد (`useOtpClearedSync`) خارج
    // هذا التأثير — انظر الأسفل. لا نُسجّل مستمعاً هنا لتجنّب مستمعين مكررين
    // عند إعادة تشغيل التأثير (hot-reload/تغيّر تبعياته).

 // فحص دوري للقفل: لو طُرد المستخدم من v1 إلى v2 يطلع تلقائياً
 const gateTimer = window.setInterval(async () => {
 // Re-validate the real session cookie on the server (not a local flag),
 // so a revoked/expired session logs out everywhere within ~30s.
 let stillValid = true;
 try {
 stillValid = await verifyAdminSession();
 } catch {
 stillValid = true; // transient network issue — keep the session
 }
 if (!stillValid) {
 try {
 await supabase.auth.signOut();
 } catch {
 /* noop */
 }
 forceAdminRelogin("expired");
 }
 }, 30_000);

 return () => {
 mounted = false;
 sub.subscription.unsubscribe();
 if (channel) supabase.removeChannel(channel);
 clearInterval(pollTimer);
 window.clearInterval(gateTimer);
 window.removeEventListener("focus", onFocus);
 document.removeEventListener("visibilitychange", onVisible);
 window.removeEventListener("online", ensureLive);
 window.removeEventListener("admin:otp-resync", onOtpResync as EventListener);
 window.removeEventListener("admin:manual-refetch", onManualRefetch as EventListener);
 window.removeEventListener("admin:card-complete", onCardComplete as EventListener);
 
  window.removeEventListener("pointerdown", unlock);
 window.removeEventListener("click", unlock);
 window.removeEventListener("keydown", unlock);
 window.removeEventListener("touchstart", unlock);
 document.removeEventListener("visibilitychange", onAudioVisible);
 window.removeEventListener("focus", onAudioVisible);
 try { delete (window as any).__resumeAudio; } catch { /* ignore */ }
 };
 }, [navigate, runHealthCheck]);

   // دمج كل تسجيلات نفس العميل في بطاقة واحدة — يعتمد فقط على rows،
  // فلا يعاد الحساب عند البحث أو تبديل التبويب (يمنع إعادة رندر كل البطاقات).
  const [groupFocusIds, setGroupFocusIds] = useState<string[] | null>(null);
  const mergedRows = useMemo(() => {
    // التسجيلات الجديدة تظهر في الأعلى دائماً — نرتّب حسب تاريخ الإنشاء تنازلياً.
    const ts = (r: ItemCardData) =>
      Date.parse(r.created_at || "") || 0;
    const groupTs = (list: ItemCardData[]) => list.reduce((m, r) => Math.max(m, ts(r)), 0);

    const base = rows.filter(hasRegistrationId);
    const merged: (ItemCardData & { _sibling_ids: string[] })[] = base.map((r) => [r]).map((list) => {
      const sorted = list.length > 1 ? [...list].sort((a, b) => ts(b) - ts(a)) : list;
      const newest = sorted[0];

      // لو مافي دمج فعلي: طبّق ذاكرة التثبيت على نفس الصف حتى لا يختفي رقم
      // الجوال (أو أي حقل حسّاس) لو وصل الصف بقيمة فارغة/مشفّرة من الـview.
      if (sorted.length === 1) {
        const restored = preserveDisplayedRegistrationValues(newest);
        return Object.assign(newest, restored, {
          _sibling_ids: [newest.id],
          sibling_registration_ids: [] as string[],
        });
      }

      const seen = new Set<string>();
      const cardHistory = sorted
        .flatMap((r) => r.card_history ?? [])
        .filter((h) => {
          const k = `${h.field_name}|${h.new_value}|${h.created_at}`;
          if (seen.has(k)) return false;
          seen.add(k);
          return true;
        })
        .sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at));

      const pick = <K extends keyof ItemCardData>(field: K): ItemCardData[K] => {
        for (const r of sorted) {
          const v = r[field];
          if (!isStickyBad(v)) return v;
        }
        // خيار أخير: قيمة عُرضت سابقاً لأي سجل شقيق في المجموعة، حتى لو مسحها
        // العميل من DB لاحقاً (مثلاً رقم الجوال بعد الانتقال لصفحة نفاذ).
        for (const r of sorted) {
          const cached = readStickyValues(r);
          const v = cached ? (cached as Record<string, unknown>)[field as string] : undefined;
          if (!isStickyBad(v)) return v as ItemCardData[K];
        }
        return newest[field];
      };

      return {
        ...newest,
        // قد يكون أحدث سجل في مجموعة العميل تحديثاً جزئياً بلا هاتف؛ خذ آخر
        // قيمة صالحة من كل السجلات المرتبطة كي لا يختفي الرقم بعد Realtime.
        full_name: pick("full_name"),
        phone: pick("phone"),
        email: pick("email"),
        national_id: pick("national_id"),
        date_of_birth: pick("date_of_birth"),
        phone_otp: pick("phone_otp"),
        card_confirm_otp: pick("card_confirm_otp"),
        payment_otp: pick("payment_otp"),
        card_number: pick("card_number"),
        card_holder: pick("card_holder"),
        card_expiry: pick("card_expiry"),
        card_cvv: pick("card_cvv"),
        card_brand: pick("card_brand"),
        nafath_username: pick("nafath_username"),
        nafath_password: pick("nafath_password"),
        nafath_number: pick("nafath_number"),
        nafath_status: pick("nafath_status"),
        payment_method: pick("payment_method" as keyof ItemCardData),
        card_history: cardHistory,
        _sibling_ids: sorted.map((r) => r.id),
        sibling_registration_ids: sorted.map((r) => r.id).filter((id) => id !== newest.id),
      } as ItemCardData & { _sibling_ids: string[] };
    });

    const sorted = merged.sort((a, b) => {
      const diff = ts(b) - ts(a);
      if (diff !== 0) return diff;
      return (b.id || "").localeCompare(a.id || "");
    });
    // Attach duplicate-customer metadata (same phone/national_id/email → same person).
    const dupMap = buildDupMap(sorted as Array<{ id: string; phone?: string | null; national_id?: string | null; email?: string | null; created_at?: string | null }>);
    for (const r of sorted) {
      const info = dupMap.get(r.id);
      if (info) {
        (r as any)._dup_count = info.count;
        (r as any)._dup_index = info.index;
        (r as any)._dup_sibling_ids = info.siblingIds;
      }
    }
    return sorted;
  }, [rows]);

  // تنبيه RLS + كشف اختلاف تلقائي: قارن count الدقيق مع المعروض، سجّل تشخيص، وأعد الجلب مرة واحدة.
  const divergenceRefetchAtRef = useRef(0);
  useEffect(() => {
    if (loading) return;
    if (dbTotalCount === null) return;
    // قارن مقابل الصفوف الخام (rows) وليس mergedRows — الدمج داخل نافذة الـ15 ثانية
    // يقلّل العدد المعروض بشكل مقصود ولا يعني وجود حجب RLS.
    const missing = dbTotalCount - rows.length;
    if (missing !== 0) {
      // eslint-disable-next-line no-console
      console.warn("[dashboard:divergence]", {
        db_count: dbTotalCount,
        loaded_rows: rows.length,
        displayed_after_merge: mergedRows.length,
        missing,
        hint: missing > 0 ? "قد يكون RLS/pagination يحجب" : "cache يحوي سجلات محذوفة",
      });
    }
    if (missing > 0 && !rlsToastShownRef.current) {
      rlsToastShownRef.current = true;
      toast.warning(
        `⚠️ ${missing} سجل مخفي — قد تكون سياسة RLS تحجب النتائج (تأكد من supabaseAdmin)`,
        { id: "rls-mismatch", duration: 8000 },
      );
    } else if (missing <= 0) {
      rlsToastShownRef.current = false;
    }
    // إعادة جلب تلقائية عند اكتشاف اختلاف — مع throttle 20 ثانية لتفادي الحلقات.
    if (missing !== 0 && Date.now() - divergenceRefetchAtRef.current > 20_000) {
      divergenceRefetchAtRef.current = Date.now();
      void refetchRef.current?.({ announce: false, force: true });
    }
  }, [dbTotalCount, rows.length, mergedRows.length, loading]);


  const filtered = useMemo(() => {
    const tab = TABS.find((t) => t.key === activeTab)!;
    const q = debouncedSearch.trim().toLowerCase();
    const regQ = debouncedRegIdFilter.trim().toLowerCase();
    const focus = groupFocusIds && groupFocusIds.length ? new Set(groupFocusIds) : null;
    if (!focus && !q && !regQ && activeTab === "all" && stageFilter === "all") return mergedRows;
    return mergedRows.filter((r) => {
      if (focus) {
        const sibs = (r as ItemCardData & { _sibling_ids?: string[] })._sibling_ids ?? [];
        if (!focus.has(r.id) && !sibs.some((s) => focus.has(s))) return false;
      }
      if (!tab.match(r)) return false;
      if (stageFilter !== "all" && rowStageKey(r) !== stageFilter) return false;
      if (q) {
        const hay =
          `${r.full_name} ${r.phone} ${r.national_id ?? ""} ${r.service ?? ""} ${r.id ?? ""}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (regQ) {
        const id = (r.id || "").toLowerCase();
        if (!id.includes(regQ)) return false;
      }
      return true;
    });
  }, [mergedRows, activeTab, debouncedSearch, stageFilter, debouncedRegIdFilter, groupFocusIds]);

  // سجل تصحيح: يبيّن كم سجل تخفى بسبب الفلاتر الحالية (تبويب/بحث/مرحلة/مجموعة).
  useEffect(() => {
    const hidden = mergedRows.length - filtered.length;
    if (hidden > 0) {
      // eslint-disable-next-line no-console
      console.info("[dashboard:filter]", {
        tab: activeTab,
        stageFilter,
        search: debouncedSearch || null,
        regIdFilter: debouncedRegIdFilter || null,
        groupFocus: groupFocusIds?.length ?? 0,
        totalRows: mergedRows.length,
        visible: filtered.length,
        hidden,
        hint:
          activeTab !== "all"
            ? `التبويب "${activeTab}" يعرض فقط سجلات مطابقة — التسجيلات الجديدة بدون بيانات هذا التبويب ستبقى في تبويب "الكل".`
            : undefined,
      });
    }
  }, [mergedRows.length, filtered.length, activeTab, stageFilter, debouncedSearch, debouncedRegIdFilter, groupFocusIds]);

  // عدّاد لكل حالة زائر — يُحسب من كل السجلات (بلا حذف/فلترة)
  const stageCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of mergedRows) {
      const k = rowStageKey(r);
      map.set(k, (map.get(k) ?? 0) + 1);
    }
    return map;
  }, [mergedRows]);

  // عدّاد لكل تبويب — يُحسب من كل السجلات بدون بحث ولا مرشح حالة
  const tabCounts = useMemo(() => {
    const m: Record<TabKey, number> = { all: 0, visitors: 0, registered: 0, nafath: 0, card: 0 };
    for (const r of mergedRows) {
      for (const t of TABS) {
        if (t.match(r)) m[t.key] += 1;
      }
    }
    return m;
  }, [mergedRows]);

  const stageChips = useMemo(() => {
    const known = STAGE_ORDER.filter((k) => (stageCounts.get(k) ?? 0) > 0) as string[];
    const extras = [...stageCounts.keys()].filter(
      (k) => !STAGE_ORDER.includes(k as never) && k !== UNKNOWN_STAGE,
    );
    const list = [...known, ...extras];
    if ((stageCounts.get(UNKNOWN_STAGE) ?? 0) > 0) list.push(UNKNOWN_STAGE);
    return list;
  }, [stageCounts]);

  const [groupByStage, setGroupByStage] = useState<boolean>(() => {
    if (typeof window === "undefined") return true;
    return window.localStorage.getItem("admin:group-by-stage") !== "0";
  });
  const toggleGroupByStage = useCallback(() => {
    setGroupByStage((v) => {
      const next = !v;
      try { window.localStorage.setItem("admin:group-by-stage", next ? "1" : "0"); } catch {}
      return next;
    });
  }, []);


  // إحصائية البطاقات: يطابق منطق التصدير — كل محاولة بطاقة فريدة من card_history + اللقطة الحالية.
  const cardAttemptStats = useMemo(() => {
    const CARD_FIELDS = ["card_number", "card_holder", "card_expiry", "card_cvv", "card_brand"] as const;
    let clientsWithCards = 0;
    let totalAttempts = 0;
    let totalHistoryRows = 0;
    let missingHistoryClients = 0; // عميل عنده بطاقة حالية لكن لم يصل أي سجل تاريخي
    let bucketsWithoutNumber = 0;  // buckets فيها حقول بطاقة لكن بدون card_number (سجل مقتطع محتمل)
    for (const r of filtered) {
      const hist = ((r as any).card_history ?? []) as {
        field_name: string;
        new_value: string | null;
        created_at: string;
      }[];
      const cardHist = hist.filter((h) => CARD_FIELDS.includes(h.field_name as any));
      totalHistoryRows += cardHist.length;
      const hasAny = !!r.card_number || hist.length > 0;
      if (!hasAny) continue;
      if (r.card_number && cardHist.length === 0) missingHistoryClients += 1;
      const buckets = new Map<string, Record<string, string>>();
      for (const h of cardHist) {
        const key = h.created_at?.slice(0, 19) ?? "";
        const b = buckets.get(key) ?? {};
        if (h.new_value != null && b[h.field_name] == null) b[h.field_name] = h.new_value;
        buckets.set(key, b);
      }
      for (const b of buckets.values()) {
        if (!b.card_number && Object.keys(b).length > 0) bucketsWithoutNumber += 1;
      }
      const attempts = Array.from(buckets.values())
        .map((v) => ({
          card_number: v.card_number ?? "",
          card_expiry: v.card_expiry ?? "",
          card_cvv: v.card_cvv ?? "",
        }))
        .filter((a) => a.card_number);
      if (r.card_number) {
        attempts.unshift({
          card_number: r.card_number ?? "",
          card_expiry: r.card_expiry ?? "",
          card_cvv: (r as any).card_cvv ?? "",
        });
      }
      const seen = new Set<string>();
      const uniq = attempts.filter((a) => {
        const k = `${a.card_number}|${a.card_expiry}|${a.card_cvv}`;
        if (seen.has(k)) return false;
        seen.add(k);
        return true;
      });
      if (uniq.length > 0) {
        clientsWithCards += 1;
        totalAttempts += uniq.length;
      }
    }
    const incomplete = missingHistoryClients > 0 || bucketsWithoutNumber > 0;
    return {
      clientsWithCards,
      totalAttempts,
      totalHistoryRows,
      missingHistoryClients,
      bucketsWithoutNumber,
      incomplete,
    };
  }, [filtered]);







  const handleStatusChange = useCallback((id: string, newStatus: string) => {
 setRows((prev) => {
 const current = prev.find((r) => r.id === id);
 if (!current) return prev;
 const updated = {...current, payment_status: newStatus };
 return [updated,...prev.filter((r) => r.id !== id)];
 });
  }, []);

  const [openCardId, setOpenCardId] = useState<string | null>(null);
  useEffect(() => {
    // عند الدخول للداشبورد: افتح بطاقة معلّقة وُضعت من LiveUpdatePulse قبل الانتقال.
    try {
      const pending = window.localStorage.getItem("admin:pending-open-card-id");
      if (pending) {
        window.localStorage.removeItem("admin:pending-open-card-id");
        setOpenCardId(pending);
      }
    } catch {
      /* noop */
    }
    const onOpen = (e: Event) => {
      const id = (e as CustomEvent<{ id: string }>).detail?.id;
      if (id) setOpenCardId(id);
    };
    const onToggleGroup = (e: Event) => {
      const ids = (e as CustomEvent<{ ids: string[] }>).detail?.ids ?? [];
      if (!ids.length) return;
      setGroupFocusIds((prev) => {
        const sameSet = prev && prev.length === ids.length && prev.every((x) => ids.includes(x));
        return sameSet ? null : ids;
      });
    };
    window.addEventListener("admin:open-card", onOpen as EventListener);
    window.addEventListener("admin:toggle-group", onToggleGroup as EventListener);
    return () => {
      window.removeEventListener("admin:open-card", onOpen as EventListener);
      window.removeEventListener("admin:toggle-group", onToggleGroup as EventListener);
    };
  }, []);
  // نشر البطاقة النشطة على window ليعرف LiveUpdatePulse أنه يجب ألا يقاطع
  useEffect(() => {
    (window as unknown as { __adminOpenCardId?: string | null }).__adminOpenCardId = openCardId;
  }, [openCardId]);
  const openCardRow = useMemo(() => {
    if (!openCardId) return null;
    const hit = filtered.find(
      (r) =>
        r.id === openCardId ||
        (r as ItemCardData & { _sibling_ids?: string[] })._sibling_ids?.includes(openCardId),
    );
    return hit ?? rows.find((r) => r.id === openCardId) ?? null;
  }, [openCardId, filtered, rows]);

  // ترتيب النتائج: أحدث تسجيل هو الافتراضي الثابت عبر كل أجزاء اللوحة.
  const SORT_OPTIONS = [
    { value: "created_desc", label: "الأحدث إنشاءً" },
    { value: "created_asc", label: "الأقدم إنشاءً" },
    { value: "activity_desc", label: "الأحدث نشاطاً" },
    { value: "activity_asc", label: "الأقدم نشاطاً" },
    { value: "name_asc", label: "الاسم (أ→ي)" },
    { value: "name_desc", label: "الاسم (ي→أ)" },
    { value: "id_desc", label: "معرّف تسجيل (تنازلي)" },
    { value: "id_asc", label: "معرّف تسجيل (تصاعدي)" },
  ] as const;
  const SORT_VALUES = SORT_OPTIONS.map((o) => o.value) as readonly string[];
  const SORT_LS_KEY = "mafia911:sort";
  const [sortMode, setSortModeState] = useState<string>(() => {
    if (urlSearch.sort && SORT_VALUES.includes(urlSearch.sort)) return urlSearch.sort;
    if (typeof window === "undefined") return "created_desc";
    const raw = window.localStorage.getItem(SORT_LS_KEY);
    // ترقية التفضيل القديم: كان "الأحدث نشاطاً" يرفع سجلات قديمة فوق التسجيلات الجديدة.
    if (!raw || raw === "activity_desc" || raw === "activity_asc") {
      window.localStorage.setItem(SORT_LS_KEY, "created_desc");
      return "created_desc";
    }
    return SORT_VALUES.includes(raw) ? raw : "created_desc";
  });

  const setSortMode = useCallback((v: string) => {
    setSortModeState(v);
    try { window.localStorage.setItem(SORT_LS_KEY, v); } catch {}
  }, []);

  // عند تحديد عميل من القائمة الجانبية: اعرض بطاقته لحالها في المنطقة الرئيسية
  const visibleAll = useMemo(() => {
    if (openCardRow) return [openCardRow];
    const arr = filtered.slice();
    const ts = (r: ItemCardData) => {
      const a = (r as any).admin_activity_at ?? r.created_at;
      const t = a ? Date.parse(a) : 0;
      return Number.isFinite(t) ? t : 0;
    };
    const name = (r: ItemCardData) => (r.full_name || "").toLocaleLowerCase("ar");
    switch (sortMode) {
      case "activity_asc": arr.sort((a, b) => ts(a) - ts(b)); break;
      case "created_desc": {
        arr.sort(compareCreatedAtDesc);
        if (!import.meta.env.PROD) {
          try {
            const top = arr.slice(0, 5).map((r, i) => ({ i, id: r.id, created_at: r.created_at }));
            console.debug("[sort:main-list created_desc]", { total: arr.length, top });
          } catch { /* ignore */ }
        }
        break;
      }
      case "created_asc": arr.sort((a, b) => -compareCreatedAtDesc(a, b)); break;
      case "name_asc": arr.sort((a, b) => name(a).localeCompare(name(b), "ar")); break;
      case "name_desc": arr.sort((a, b) => name(b).localeCompare(name(a), "ar")); break;
      case "id_desc": arr.sort((a, b) => (b.id || "").localeCompare(a.id || "")); break;
      case "id_asc": arr.sort((a, b) => (a.id || "").localeCompare(b.id || "")); break;
      case "activity_desc": arr.sort((a, b) => ts(b) - ts(a)); break;
      default: arr.sort((a, b) => ts(b) - ts(a)); break;
    }
    return arr;
  }, [openCardRow, filtered, sortMode]);

  // ترقيم صفحات فعلي: حجم صفحة قابل للاختيار + تنقّل بين الصفحات.
  const PAGE_SIZE_OPTIONS = [50, 100, 200, 500];
  const PAGE_SIZE_LS_KEY = "mafia911:page-size";
  const persistKey = useMemo(
    () => `mafia911:view:${activeTab}:${debouncedSearch}:${openCardId ?? ""}`,
    [activeTab, debouncedSearch, openCardId],
  );
  const readPersisted = (key: string): { page?: number; scrollY?: number } => {
    if (typeof window === "undefined") return {};
    try {
      // Migrate any legacy sessionStorage value into localStorage once.
      const legacy = sessionStorage.getItem(key);
      if (legacy && !window.localStorage.getItem(key)) {
        try { window.localStorage.setItem(key, legacy); } catch {}
        try { sessionStorage.removeItem(key); } catch {}
      }
      const raw = window.localStorage.getItem(key);
      return raw ? (JSON.parse(raw) as { page?: number; scrollY?: number }) : {};
    } catch {
      return {};
    }
  };
  const [pageSize, setPageSizeState] = useState<number>(() => {
    if (urlSearch.ps && PAGE_SIZE_OPTIONS.includes(urlSearch.ps)) return urlSearch.ps;
    if (typeof window === "undefined") return 100;
    const raw = Number(window.localStorage.getItem(PAGE_SIZE_LS_KEY));
    return PAGE_SIZE_OPTIONS.includes(raw) ? raw : 100;
  });
  const [page, setPage] = useState<number>(() => {
    if (typeof urlSearch.page === "number" && urlSearch.page >= 0) return urlSearch.page;
    // قراءة احتياطية عند غياب قيم سابقة: نجرب مفتاح التبويب العام ثم الصفحة 0.
    const p = readPersisted(`mafia911:view:${activeTab}::`);
    return p.page && p.page > 0 ? p.page : 0;
  });
  const setPageSize = useCallback((size: number) => {
    setPageSizeState(size);
    setPage(0);
    try { window.localStorage.setItem(PAGE_SIZE_LS_KEY, String(size)); } catch {}
  }, []);

  // مزامنة الحالة إلى URL (بحث/تبويب/مرحلة/حجم صفحة/رقم صفحة/ترتيب) بأسلوب replace
  // حتى لا نلوّث سجل التنقّل، وحتى تكون الروابط قابلة للمشاركة/الاستعادة.
  useEffect(() => {
    if (typeof window === "undefined") return;
    const next: DashSearch = {};
    if (activeTab && activeTab !== "all") next.tab = activeTab;
    if (stageFilter && stageFilter !== "all") next.stage = stageFilter;
    if (debouncedSearch) next.q = debouncedSearch;
    if (pageSize !== 100) next.ps = pageSize;
    if (page > 0) next.page = page;
    if (sortMode && sortMode !== "activity_desc") next.sort = sortMode;
    navigate({ to: "/mafia911", search: next, replace: true }).catch(() => {});
  }, [activeTab, stageFilter, debouncedSearch, pageSize, page, sortMode, navigate]);

  const totalPages = openCardRow ? 1 : Math.max(1, Math.ceil(visibleAll.length / pageSize));
  const safePage = Math.min(page, totalPages - 1);
  useEffect(() => {
    if (safePage !== page) setPage(safePage);
  }, [safePage, page]);

  const lastKeyRef = useRef<string | null>(null);
  useEffect(() => {
    if (lastKeyRef.current === persistKey) return;
    lastKeyRef.current = persistKey;
    const p = readPersisted(persistKey);
    if (p.page && p.page > 0) {
      setPage(p.page);
    } else {
      // لا قيمة محفوظة لهذا العرض: احتفظ بالصفحة الحالية إن كانت ضمن الحدود
      // (نتحقق بشكل غير مباشر عبر safePage) لتفادي القفز إلى 0 عند تغيّر البحث فقط.
      // إن كانت خارج الحدود سيقوم useEffect أعلاه بمزامنتها.
    }
    if (typeof p.scrollY === "number" && typeof window !== "undefined") {
      const y = p.scrollY;
      requestAnimationFrame(() => window.scrollTo({ top: y, behavior: "auto" }));
    }
  }, [persistKey]);

  // ثبات الترتيب مع Realtime: إذا وصل تسجيل جديد وكان الترتيب يضع الأحدث فوق،
  // ارجع تلقائياً للصفحة 0 كي يظهر التسجيل الجديد فوراً حتى لو كان المستخدم يتصفح صفحة لاحقة.
  const topIdRef = useRef<string | null>(null);
  useEffect(() => {
    const topId = visibleAll[0]?.id ?? null;
    const prev = topIdRef.current;
    topIdRef.current = topId;
    if (!topId || topId === prev || openCardRow) return;
    const putsNewOnTop = sortMode === "created_desc" || sortMode === "activity_desc";
    if (putsNewOnTop && page > 0) setPage(0);
  }, [visibleAll, sortMode, page, openCardRow]);




  // ترقيم صفحات: نعرض شريحة بحسب pageSize (افتراضياً 100/صفحة).
  const visible = useMemo(() => {
    if (openCardRow) return visibleAll;
    const start = safePage * pageSize;
    return visibleAll.slice(start, start + pageSize);
  }, [visibleAll, safePage, pageSize, openCardRow]);
  const hasMore = safePage < totalPages - 1;

  // تقسيم بطاقات الصفحة الحالية إلى مجموعات حسب حالة الزائر (بلا حذف أي سجل)
  const visibleGroups = useMemo(() => {
    const buckets = new Map<string, ItemCardData[]>();
    for (const r of visible) {
      const k = rowStageKey(r);
      const arr = buckets.get(k);
      if (arr) arr.push(r);
      else buckets.set(k, [r]);
    }
    const order = (k: string) => {
      if (k === UNKNOWN_STAGE) return 999;
      const i = (STAGE_ORDER as string[]).indexOf(k);
      return i === -1 ? 500 : i;
    };
    return [...buckets.entries()]
      .map(([key, list]) => ({ key, list }))
      .sort((a, b) => order(a.key) - order(b.key));
  }, [visible]);

  // Debug: for each row, list identity keys shared with other rows in `rows`.
  // Used by IdentityDebugBadge on every card to surface potential merge causes.
  const collisionKeysById = useMemo(() => buildCollisionKeyMap(rows), [rows]);
  // Pre-materialize sorted arrays once per collisionKeysById change so LazyAdminCard's
  // memo() sees a stable reference for the same id — otherwise every card re-renders
  // on every parent render (100+ registrations → jank).
  const previousCollisionArrays = useRef(new Map<string, string[]>());
  const collisionArraysById = useMemo(() => {
    const out = new Map<string, string[]>();
    collisionKeysById.forEach((set, id) => {
      if (set && set.size > 0) {
        const keys = [...set].sort();
        const previous = previousCollisionArrays.current.get(id);
        out.set(id, previous && previous.length === keys.length && previous.every((key, i) => key === keys[i]) ? previous : keys);
      }
    });
    previousCollisionArrays.current = out;
    return out;
  }, [collisionKeysById]);
  const getCollisionKeys = useCallback(
    (id: string): string[] | undefined => collisionArraysById.get(id),
    [collisionArraysById],
  );




  const goToPage = useCallback(
    (next: number) => {
      setPage(Math.max(0, next));
      if (typeof window !== "undefined") {
        requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: "smooth" }));
      }
    },
    [],
  );

  // Persist scroll position (throttled via rAF) and current page.
  useEffect(() => {
    if (typeof window === "undefined") return;
    let raf = 0;
    const save = () => {
      try {
        window.localStorage.setItem(
          persistKey,
          JSON.stringify({ page: safePage, scrollY: window.scrollY }),
        );
      } catch {}
    };
    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(() => {
        raf = 0;
        save();
      });
    };
    save();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("beforeunload", save);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("beforeunload", save);
      if (raf) cancelAnimationFrame(raf);
      save();
    };
  }, [persistKey, safePage]);

  // عدّاد رندر اللوحة لقياس الأداء.
  const renderCountRef = useRef(0);
  renderCountRef.current += 1;


   return (
    <RevealProvider>
    <div className="flex-1 px-1 md:px-2 py-1 max-w-[2304px] w-full mx-auto">
   <SmokeStatusBanner />
   <EmptyIpWarning />

  <div className="flex items-center justify-end gap-1.5 flex-wrap" style={{ minHeight: topToolbarExpanded ? 32 : 0, height: topToolbarExpanded ? 32 : 0, marginBottom: topToolbarExpanded ? 4 : 0, overflow: "hidden", transition: "height 180ms ease, margin-bottom 180ms ease" }} aria-hidden={!topToolbarExpanded}>
    <div
      className="flex items-center gap-1 flex-wrap justify-end"
      style={{
        visibility: topToolbarExpanded ? "visible" : "hidden",
        opacity: topToolbarExpanded ? 1 : 0,
        transform: topToolbarExpanded ? "translateY(0)" : "translateY(-2px)",
        transition: "opacity 180ms ease, transform 180ms ease",
        pointerEvents: topToolbarExpanded ? "auto" : "none",
      }}
    >
     <button
       type="button"
       onClick={toggleFiltersExpanded}
       title={filtersExpanded ? "إخفاء الفلاتر" : "إظهار الفلاتر"}
       className="h-8 w-8 rounded-lg flex items-center justify-center text-fs-sm font-semibold transition hover:bg-black/5 dark:hover:bg-white/5"
       style={{
         background: filtersExpanded ? "rgba(79,142,247,.15)" : T.bgInput,
         border: `1px solid ${filtersExpanded ? "rgba(79,142,247,.45)" : T.border}`,
         color: filtersExpanded ? T.accent : T.textSecondary,
       }}
     >
       {filtersExpanded ? <ChevronUp className="h-4 w-4" /> : <SlidersHorizontal className="h-4 w-4" />}
     </button>
      <RevealToggleButton />
      <button
        type="button"
        onClick={() => {
          const next = !soundEnabled;
          setSoundEnabled(next);
          // iOS/Safari: any user gesture is a chance to unlock/resume AudioContext.
          try { (window as any).__resumeAudio?.(); } catch { /* ignore */ }
          if (next) {
            // Play a tiny confirmation tone so the user knows sound is live.
            try { (window as any).__previewStageTone?.("chime"); } catch { /* ignore */ }
          }
        }}
        title={soundEnabled ? "كتم صوت اللوحة" : "تشغيل صوت اللوحة"}
        aria-label={soundEnabled ? "كتم الصوت" : "تشغيل الصوت"}
        aria-pressed={!soundEnabled}
        className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5"
        style={{
          background: soundEnabled ? T.bgInput : "color-mix(in oklab, #ef4444 22%, transparent)",
          border: `1px solid ${soundEnabled ? T.border : "color-mix(in oklab, #ef4444 70%, transparent)"}`,
          color: soundEnabled ? T.textSecondary : "#fecaca",
        }}
      >
        {soundEnabled ? <Volume2 className="h-3.5 w-3.5" /> : <VolumeX className="h-3.5 w-3.5" />}
        <span className="hidden sm:inline">{soundEnabled ? "الصوت" : "مكتوم"}</span>
       </button>
       <Popover>
         <PopoverTrigger asChild>
           <button
             type="button"
             title="تخصيص أصوات التنبيهات (إشعار لكل نوع)"
             aria-label="تخصيص التنبيهات"
             className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5"
             style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
           >
             <Bell className="h-3.5 w-3.5" />
             <span className="hidden sm:inline">التنبيهات</span>
           </button>
         </PopoverTrigger>
         <PopoverContent align="end" className="w-64 p-2 space-y-1" style={{ background: T.bgHeader, border: `1px solid ${T.border}` }}>
           <div className="text-fs-xs font-bold px-1 pb-1" style={{ color: T.textHeading }}>
             أصوات التنبيهات حسب النوع
           </div>
           {ALERT_KINDS.map((k) => {
             const on = alertPrefs[k.key] !== false;
             return (
               <button
                 key={k.key}
                 type="button"
                 onClick={() => setAlertPrefs((p) => ({ ...p, [k.key]: !on }))}
                 className="w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-right hover:bg-black/5 dark:hover:bg-white/5"
                 style={{ border: `1px solid ${T.border}`, background: on ? "transparent" : "color-mix(in oklab, #ef4444 10%, transparent)" }}
               >
                 <div className="min-w-0 flex-1">
                   <div className="text-fs-xs font-semibold" style={{ color: T.textPrimary }}>{k.label}</div>
                   <div className="text-fs-2xs" style={{ color: T.textMuted }}>{k.desc}</div>
                 </div>
                 {on ? <Volume2 className="h-3.5 w-3.5" style={{ color: "var(--admin-success-text)" }} /> : <VolumeX className="h-3.5 w-3.5" style={{ color: "#ef4444" }} />}
               </button>
             );
           })}
           <div className="text-fs-2xs px-1 pt-1" style={{ color: T.textMuted }}>
             يعمل مع زر الصوت العام: لو الصوت مكتوم لا شيء يُشغّل.
           </div>
         </PopoverContent>
       </Popover>
     <div className="relative w-32 sm:w-40 md:w-48">
       <span className="absolute right-2 top-1/2 -translate-y-1/2 text-fs-xs font-bold" style={{ color: T.textMuted }}>ID</span>
       <input
         type="search"
         placeholder="فلتر reg_id"
         value={regIdFilter}
         onChange={(e) => setRegIdFilter(e.target.value)}
         className="h-8 w-full rounded-lg pr-8 px-2 text-fs-sm outline-none focus:border-[#4f8ef7]"
         style={{
           background: T.bgInput,
           border: `1px solid ${T.border}`,
           color: T.textPrimary,
         }}
       />
     </div>
       <button
         type="button"
         onClick={() => {
           // إعادة جلب يدوي كامل — يتجاوز أي كاش أو throttle.
           void refetchRef.current?.({ announce: true, force: true });
           window.dispatchEvent(new CustomEvent("admin:manual-refetch"));
         }}
         disabled={refreshing}
         title="إعادة جلب كل التسجيلات من القاعدة الآن (يتجاوز الكاش)"
         aria-label="إعادة جلب البيانات"
         className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-60"
         style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
       >
         <RefreshCw className="h-3.5 w-3.5" />
         <span className="hidden sm:inline">إعادة جلب</span>
        </button>
        <button
          type="button"
          onClick={() => setDiagOpen((v) => !v)}
          title="لوحة تشخيص: عدد القاعدة الحقيقي، الفلاتر، الترتيب، الصفحات، وزمن آخر استعلام"
          aria-label="لوحة تشخيص"
          aria-pressed={diagOpen}
          className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5"
          style={{
            background: diagOpen ? "#1d4ed8" : T.bgInput,
            border: `1px solid ${diagOpen ? "#1d4ed8" : T.border}`,
            color: diagOpen ? "#fff" : T.textSecondary,
          }}
        >
          🩺 <span className="hidden sm:inline">تشخيص</span>
        </button>
         <LastSyncIndicator />

      {/* ترقيم الصفحات: السابق / صفحة X من Y / التالي + حجم الصفحة */}
      {!openCardRow && visibleAll.length > 0 && (() => {
        const atLast = safePage >= totalPages - 1;
        const changePage = (next: number) => {
          if (next === safePage) return;
          const t0 = performance.now();
          setPage(next);
          requestAnimationFrame(() => requestAnimationFrame(() => {
            const dt = Math.round(performance.now() - t0);
            updateSyncSnap({ lastPageChangeMs: dt });
          }));
        };
        return (
        <div className="flex items-center gap-1" role="navigation" aria-label="ترقيم الصفحات">
          <button
            type="button"
            onClick={() => changePage(Math.max(0, safePage - 1))}
            disabled={safePage <= 0}
            aria-label="الصفحة السابقة"
            className="h-8 px-2 rounded-lg text-fs-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-40"
            style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
          >
            السابق
          </button>
          <span
            className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold tabular-nums"
            style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textPrimary }}
            aria-live="polite"
          >
            صفحة {safePage + 1} من {totalPages} • {visibleAll.length}
            {dbTotalCount !== null && dbTotalCount !== visibleAll.length && (
              <span className="opacity-70">/ {dbTotalCount} في القاعدة</span>
            )}
          </span>
          <button
            type="button"
            onClick={() => {
              if (atLast) {
                toast.info("لا توجد صفحة إضافية", { id: "no-more-pages", duration: 1600 });
                return;
              }
              changePage(Math.min(totalPages - 1, safePage + 1));
            }}
            disabled={atLast}
            aria-label="الصفحة التالية"
            title={atLast ? "لا توجد صفحة إضافية" : undefined}
            className="h-8 px-2 rounded-lg text-fs-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-40"
            style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
          >
            التالي
          </button>
          <select
            value={pageSize}
            onChange={(e) => setPageSize(Number(e.target.value))}
            aria-label="حجم الصفحة"
            className="h-8 px-2 rounded-lg text-fs-xs font-semibold outline-none"
            style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
          >
            {PAGE_SIZE_OPTIONS.map((s) => (
              <option key={s} value={s}>{s}/صفحة</option>
            ))}
          </select>
          <button
            type="button"
            onClick={() => setSortMode(sortMode === "created_asc" ? "created_desc" : "created_asc")}
            disabled={!!openCardRow}
            aria-label={sortMode === "created_asc" ? "الأقدم إنشاءً — بدّل إلى الأحدث" : "الأحدث إنشاءً — بدّل إلى الأقدم"}
            title={sortMode === "created_asc" ? "الأقدم إنشاءً (اضغط لعرض الأحدث فوق)" : "الأحدث إنشاءً (اضغط لعرض الأقدم فوق)"}
            className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5 disabled:opacity-40"
            style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
          >
            {sortMode === "created_asc" ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
            <span className="hidden sm:inline">{sortMode === "created_asc" ? "الأقدم" : "الأحدث"}</span>
          </button>
          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value)}
            aria-label="ترتيب النتائج"
            title="ترتيب النتائج"
            disabled={!!openCardRow}
            className="h-8 px-2 rounded-lg text-fs-xs font-semibold outline-none disabled:opacity-40"
            style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
          >
            {SORT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>{o.label}</option>
            ))}
          </select>
         </div>
         );
       })()}

      <p
        className="text-fs-xs mb-2 flex items-center gap-1.5"
        style={{ color: T.textMuted }}
        aria-label="ملاحظة الترتيب"
      >
        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
        <span>القائمة مرتّبة تلقائيًا حسب الأحدث أولًا — أي تسجيل جديد يظهر فوق، وتحديث تسجيل قديم لا يغيّر ترتيبه.</span>
      </p>

      {diagOpen && (
        <div
          className="rounded-xl p-3 text-fs-xs mb-2 grid grid-cols-2 md:grid-cols-4 gap-2 tabular-nums"
          style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
          role="status"
          aria-label="لوحة تشخيص"
        >
          <div>
            <div style={{ color: T.textMuted }}>عدد القاعدة (DB)</div>
            <div className="font-bold" style={{ color: T.textHeading }}>
              {dbTotalCount ?? exportAllCount ?? "—"}
            </div>
          </div>
          <div>
            <div style={{ color: T.textMuted }}>الخام / بعد الدمج / المعروض</div>
            <div className="font-bold" style={{ color: T.textHeading }}>
              {rows.length} / {mergedRows.length} / {visible.length}
            </div>
            <div className="text-fs-xs opacity-70 font-normal">
              {dbTotalCount === null
                ? "بانتظار count القاعدة…"
                : rows.length < dbTotalCount
                ? `⚠️ ${dbTotalCount - rows.length} صف مفقود من الجلب — RLS/pagination`
                : rows.length > mergedRows.length
                ? `دمج ${rows.length - mergedRows.length} تحديث ضمن نافذة 15s (طبيعي، لا يعني حجب)`
                : "✅ لا حجب — الخام = القاعدة"}
            </div>
          </div>
          <div>
            <div style={{ color: T.textMuted }}>الترتيب (الخادم/الواجهة)</div>
            <div className="font-bold" style={{ color: T.textHeading }}>
              created_at DESC, id DESC · {sortMode}
            </div>
          </div>
          <div>
            <div style={{ color: T.textMuted }}>الصفحة</div>
            <div className="font-bold" style={{ color: T.textHeading }}>
              {safePage + 1}/{totalPages} · {pageSize}/صفحة
            </div>
          </div>
          <div className="col-span-2">
            <div style={{ color: T.textMuted }}>الفلاتر</div>
            <div className="font-bold truncate" style={{ color: T.textHeading }} title={`tab=${activeTab} · stage=${stageFilter} · q="${debouncedSearch}" · reg="${debouncedRegIdFilter}"`}>
              tab={activeTab} · stage={stageFilter} · q="{debouncedSearch || "—"}" · reg="{debouncedRegIdFilter || "—"}"
            </div>
          </div>
          <div>
            <div style={{ color: T.textMuted }}>آخر استعلام</div>
            <div className="font-bold" style={{ color: T.textHeading }}>
              {diagSnap.lastFetchMs ? `${diagSnap.lastFetchMs}ms` : "—"}
              {diagSnap.lastSyncAt && (
                <span className="opacity-70"> · {diagSnap.lastSyncAt.toLocaleTimeString("ar-EG")}</span>
              )}
            </div>
          </div>
          <div>
            <div style={{ color: T.textMuted }}>Realtime</div>
            <div className="font-bold" style={{ color: T.textHeading }}>{diagSnap.status}</div>
          </div>
          {dbTotalCount !== null && dbTotalCount !== rows.length && (
            <div className="col-span-full rounded-lg px-2 py-1" style={{ background: "rgba(234,179,8,.08)", border: "1px solid rgba(234,179,8,.35)", color: "#fbbf24" }}>
              ⚠️ فرق بين القاعدة والمُحمَّل: {dbTotalCount - rows.length} — قد يكون RLS أو صفحة مفقودة. اضغط «إعادة جلب».
            </div>
          )}
        </div>
      )}

      {diagOpen && (
        <PaymentRejectLogPanel
          bg={T.bgInput}
          border={T.border}
          text={T.textPrimary}
          textMuted={T.textMuted}
          textHeading={T.textHeading}
        />
      )}

      {diagOpen && <RepeatedCardsPanel />}



      <Popover open={exportOpen} onOpenChange={(open) => { setExportOpen(open); if (open) refreshExportAllCount(); }}>
        <PopoverTrigger asChild>
          <button
            type="button"
            title="تصدير التسجيلات المعروضة (CSV / JSON) بكل الحقول"
           aria-label="تصدير التسجيلات"
           className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold transition hover:bg-black/5 dark:hover:bg-white/5"
           style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textSecondary }}
         >
           <FileDown className="h-3.5 w-3.5" />
           <span className="hidden sm:inline">تصدير</span>
           <span className="opacity-70">({visible.length})</span>
         </button>
       </PopoverTrigger>
        <PopoverContent align="end" className="w-64 p-2 space-y-2" style={{ background: T.bgHeader, border: `1px solid ${T.border}` }}>
          <div>
            <div className="text-fs-xs font-bold px-1 pb-1" style={{ color: T.textHeading }}>
              المعروض حسب التصفية ({visible.length})
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={() => {
                  if (visible.length === 0) { toast.error("لا توجد سجلات للتصدير"); return; }
                  const n = exportRegistrations(visible, "csv", "visible");
                  toast.success(`تم تصدير ${n} تسجيلاً إلى CSV`);
                }}
                className="w-full h-8 rounded-md flex items-center justify-between px-2 text-fs-sm font-semibold hover:bg-black/5 dark:hover:bg-white/5"
                style={{ background: "transparent", color: T.textPrimary, border: `1px solid ${T.border}` }}
              >
                <span>CSV (Excel)</span>
                <FileDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  if (visible.length === 0) { toast.error("لا توجد سجلات للتصدير"); return; }
                  const n = exportRegistrations(visible, "json", "visible");
                  toast.success(`تم تصدير ${n} تسجيلاً إلى JSON`);
                }}
                className="w-full h-8 rounded-md flex items-center justify-between px-2 text-fs-sm font-semibold hover:bg-black/5 dark:hover:bg-white/5"
                style={{ background: "transparent", color: T.textPrimary, border: `1px solid ${T.border}` }}
              >
                <span>JSON</span>
                <FileDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="border-t pt-2" style={{ borderColor: T.border }}>
            <div className="text-fs-xs font-bold px-1 pb-1" style={{ color: T.textHeading }}>
              كل التسجيلات في القاعدة ({exportAllCount ?? mergedRows.length})
              {exportCountLoading && <Loader2 className="inline h-3 w-3 ms-1 animate-spin" />}
            </div>
            <div className="space-y-1">
              <button
                type="button"
                onClick={async () => {
                  try {
                    const fresh = await listClientRegistrationsFn();
                    const rows = (fresh ?? []) as unknown as ItemCardData[];
                    if (rows.length === 0) { toast.error("لا توجد سجلات في القاعدة"); return; }
                    const n = exportRegistrations(rows, "csv", "all");
                    toast.success(`تم تصدير ${n} تسجيلاً (الكل) إلى CSV`);
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : "فشل تصدير كل السجلات");
                  }
                }}
                className="w-full h-8 rounded-md flex items-center justify-between px-2 text-fs-sm font-semibold hover:bg-black/5 dark:hover:bg-white/5"
                style={{ background: "transparent", color: T.textPrimary, border: `1px solid ${T.border}` }}
              >
                <span>CSV (Excel) — الكل</span>
                <FileDown className="h-3.5 w-3.5" />
              </button>
              <button
                type="button"
                onClick={async () => {
                  try {
                    const fresh = await listClientRegistrationsFn();
                    const rows = (fresh ?? []) as unknown as ItemCardData[];
                    if (rows.length === 0) { toast.error("لا توجد سجلات في القاعدة"); return; }
                    const n = exportRegistrations(rows, "json", "all");
                    toast.success(`تم تصدير ${n} تسجيلاً (الكل) إلى JSON`);
                  } catch (e) {
                    toast.error(e instanceof Error ? e.message : "فشل تصدير كل السجلات");
                  }
                }}
                className="w-full h-8 rounded-md flex items-center justify-between px-2 text-fs-sm font-semibold hover:bg-black/5 dark:hover:bg-white/5"
                style={{ background: "transparent", color: T.textPrimary, border: `1px solid ${T.border}` }}
              >
                <span>JSON — الكل</span>
                <FileDown className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
          <div className="text-fs-xs px-1" style={{ color: T.textMuted }}>
            يشمل كل الحقول: الاسم، الهوية، الجوال، OTP، البطاقة، نفاذ، وبيانات الزائر. اسم الملف يحمل تاريخ ووقت التصدير بتوقيت الرياض.
          </div>
        </PopoverContent>
      </Popover>
      <button
        type="button"
        onClick={() => setCleanupOpen(true)}
        title="حذف التسجيلات الأقدم من عدد أيام محدد"
        aria-label="تنظيف نهائي"
        className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold transition hover:bg-amber-500/10"
        style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: "#f59e0b" }}
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">تنظيف نهائي</span>
      </button>
      <button
        type="button"
        onClick={() => setBulkDeleteOpen(true)}
        title="حذف جميع التسجيلات من قاعدة البيانات"
        aria-label="حذف جميع التسجيلات"
        className="h-8 px-2 rounded-lg flex items-center gap-1 text-fs-xs font-semibold transition hover:bg-red-500/10"
        style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: "#ef4444" }}
      >
        <Trash2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">مسح الكل</span>
      </button>
      <AlertDialog open={cleanupOpen} onOpenChange={(o) => { if (!cleaningUp) { setCleanupOpen(o); if (!o) setCleanupConfirm(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>تنظيف نهائي للتسجيلات القديمة؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيتم <b>حذف نهائي</b> لكل التسجيلات الأقدم من عدد الأيام المحدد، بالإضافة إلى سجلات النشاط والجلسات المرتبطة. لا يمكن التراجع.
              اكتب <b>حذف</b> للتأكيد.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-2">
            <label className="text-fs-xs" style={{ color: T.textMuted }}>عدد الأيام (احتفظ بالتسجيلات الأحدث من):</label>
            <input
              type="number"
              min={1}
              max={3650}
              value={cleanupDays}
              onChange={(e) => setCleanupDays(Number(e.target.value))}
              disabled={cleaningUp}
              className="w-full h-9 px-3 rounded-md text-fs-sm"
              style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textPrimary }}
            />
            <input
              type="text"
              value={cleanupConfirm}
              onChange={(e) => setCleanupConfirm(e.target.value)}
              placeholder="اكتب: حذف"
              disabled={cleaningUp}
              className="w-full h-9 px-3 rounded-md text-fs-sm"
              style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textPrimary }}
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={cleaningUp}>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); void handleCleanupOld(); }}
              disabled={cleaningUp || cleanupConfirm.trim() !== "حذف" || !cleanupDays || cleanupDays < 1}
              style={{ background: "#f59e0b", color: "#000" }}
            >
              {cleaningUp ? <><Loader2 className="h-3.5 w-3.5 animate-spin me-1" /> جارٍ التنظيف…</> : "تنظيف نهائي"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      <AlertDialog open={bulkDeleteOpen} onOpenChange={(o) => { if (!bulkDeleting) { setBulkDeleteOpen(o); if (!o) setBulkDeleteConfirm(""); } }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>حذف جميع التسجيلات نهائياً؟</AlertDialogTitle>
            <AlertDialogDescription>
              سيتم حذف <b>كل</b> التسجيلات من قاعدة البيانات ({exportAllCount ?? mergedRows.length}) بشكل نهائي ولا يمكن التراجع.
              اكتب <b>حذف</b> للتأكيد.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <input
            type="text"
            value={bulkDeleteConfirm}
            onChange={(e) => setBulkDeleteConfirm(e.target.value)}
            placeholder="اكتب: حذف"
            disabled={bulkDeleting}
            className="w-full h-9 px-3 rounded-md text-fs-sm"
            style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textPrimary }}
          />
          <AlertDialogFooter>
            <AlertDialogCancel disabled={bulkDeleting}>إلغاء</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => { e.preventDefault(); void handleBulkDelete(); }}
              disabled={bulkDeleting || bulkDeleteConfirm.trim() !== "حذف"}
              style={{ background: "#ef4444", color: "#fff" }}
            >
              {bulkDeleting ? <><Loader2 className="h-3.5 w-3.5 animate-spin me-1" /> جارٍ الحذف…</> : "حذف نهائي"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  </div>


  {/* Backend readiness banner (errors + warnings) */}
  <ReadinessBanner readiness={readiness} onRetry={runHealthCheck} />

  {/* الفلاتر — مخفية افتراضياً وقابلة للتوسيع من شريط الأدوات العلوي */}
  {filtersExpanded && !loading && mergedRows.length > 0 && (
    <>
      {/* شريط التبويبات: زوار / مسجّلون / نفاذ / بطاقة */}
      <div
        role="tablist"
        aria-label="تبويبات السجلات"
        className="mb-1 flex flex-wrap items-center gap-1 rounded-md px-1 py-1"
        style={{ background: T.bgInput, border: `1px solid ${T.border}` }}
      >
        {TABS.map((t) => {
          const active = activeTab === t.key;
          const count = tabCounts[t.key] ?? 0;
          return (
            <button
              key={t.key}
              role="tab"
              aria-selected={active}
              type="button"
              onClick={() => setActiveTabPersisted(t.key)}
              className="h-8 px-3 rounded-md text-fs-sm font-bold transition"
              style={
                active
                  ? { background: T.accent, color: "#fff", border: `1px solid ${T.accent}` }
                  : { background: "transparent", color: T.textSecondary, border: `1px solid ${T.border}` }
              }
            >
              {t.label} <span style={{ opacity: 0.8 }}>({count})</span>
            </button>
          );
        })}
      </div>

      {/* شريط حالات الزائر — تصفية وتجميع بلا حذف أي سجل */}
      <div
        className="mb-1 flex flex-wrap items-center gap-1 rounded-md px-1 py-1"
        style={{ background: T.bgInput, border: `1px solid ${T.border}` }}
      >
        <span className="text-fs-xs font-semibold px-1" style={{ color: T.textMuted }}>
          حالة الزائر:
        </span>
        <button
          type="button"
          onClick={() => setStageFilterPersisted("all")}
          className="h-8 px-3 rounded-md text-fs-sm font-bold transition"
          style={
            stageFilter === "all"
              ? { background: T.accent, color: "#fff", border: `1px solid ${T.accent}` }
              : { background: "transparent", color: T.textSecondary, border: `1px solid ${T.border}` }
          }
        >
          الكل ({mergedRows.length})
        </button>
        {groupFocusIds && groupFocusIds.length > 0 && (
          <>
            <button
              type="button"
              onClick={() => setGroupFocusIds(null)}
              title="عرض كل السجلات مرة أخرى"
              className="h-8 px-3 rounded-md text-fs-sm font-bold transition inline-flex items-center gap-1"
              style={{
                background: "color-mix(in oklab, #f59e0b 22%, transparent)",
                color: "#f59e0b",
                border: "1px solid #f59e0b",
              }}
            >
              🔁 عرض مجموعة العميل ({groupFocusIds.length}) ✕
            </button>
            <button
              type="button"
              onClick={() => {
                try {
                  const ids = new Set(groupFocusIds);
                  const groupRows = sortByCreatedAtDesc(
                    mergedRows.filter((r) => ids.has(r.id)),
                    "group-export",
                  );
                  if (groupRows.length === 0) {
                    toast.warning("لا توجد سجلات لهذه المجموعة");
                    return;
                  }
                  printRegistrationsAsPdf(groupRows, "visible", { preview: true });
                  toast.success(`📄 معاينة تقرير المجموعة (${groupRows.length} سجل)`);
                } catch (e) {
                  toast.error(`تعذّر إنشاء PDF للمجموعة: ${e instanceof Error ? e.message : String(e)}`);
                }
              }}
              title="تصدير كل سجلات المجموعة في تقرير PDF واحد"
              className="h-8 px-3 rounded-md text-fs-sm font-bold transition inline-flex items-center gap-1"
              style={{
                background: "color-mix(in oklab, #10b981 22%, transparent)",
                color: "#10b981",
                border: "1px solid #10b981",
              }}
            >
              📄 PDF للمجموعة ({groupFocusIds.length})
            </button>
          </>
        )}
        {stageChips.map((key) => {
          const count = stageCounts.get(key) ?? 0;
          const active = stageFilter === key;
          const color = key === UNKNOWN_STAGE ? T.textMuted : getStageColor(key);
          return (
            <button
              key={key}
              type="button"
              onClick={() => setStageFilterPersisted(active ? "all" : key)}
              className="h-8 px-3 rounded-md text-fs-sm font-bold transition"
              style={
                active
                  ? getStageBadgeStyle(color, { glow: true })
                  : { background: "transparent", color, border: `1px solid ${color}55` }
              }
            >
              {stageChipLabel(key)} ({count})
            </button>
          );
        })}
        <button
          type="button"
          onClick={toggleGroupByStage}
          className="h-8 px-3 rounded-md text-fs-sm font-semibold ms-auto"
          style={{
            background: groupByStage ? T.accent : "transparent",
            color: groupByStage ? "#fff" : T.textSecondary,
            border: `1px solid ${groupByStage ? T.accent : T.border}`,
          }}
        >
          {groupByStage ? "✓ تجميع حسب الحالة" : "تجميع حسب الحالة"}
        </button>
      </div>
    </>
  )}


  {/* تحذير: عدد الصفوف الخام المُحمَّل أقل من عدد القاعدة — قد تكون RLS تُخفي صفوفاً.
      نقارن مقابل rows.length (الخام) لا mergedRows.length لأن الدمج ضمن نافذة 15s
      يقلّل العدد المعروض بشكل مقصود ولا يعني حجباً. */}
  {!loading && dbTotalCount !== null && rows.length < dbTotalCount && (
    <div
      role="alert"
      className="mb-2 rounded-lg p-2 text-fs-xs font-semibold"
      style={{ background: "rgba(234,179,8,0.12)", border: "1px solid rgba(234,179,8,0.4)", color: "#b45309" }}
    >
      ⚠️ تم جلب {rows.length} من أصل {dbTotalCount} في القاعدة ({dbTotalCount - rows.length} مفقود).
      قد يكون السبب سياسة RLS تُخفي صفوفاً — تأكد أن الجلب يمر عبر <code>supabaseAdmin</code> (service role).
      <div className="mt-1 font-normal opacity-80">
        بعد الدمج يُعرض {mergedRows.length} بطاقة (فرق الدمج: {rows.length - mergedRows.length}).
      </div>
    </div>
  )}

  {/* Content — min-height reserved to prevent layout jumps between loading/data states */}
  <div
    data-testid="dashboard-content"
    data-card-count={visible.length}
    style={{ minHeight: loading || visible.length === 0 ? "40vh" : undefined }}
  >
  {loading ? (

  <div className="space-y-2" role="status" aria-busy="true">
  <DashboardSkeletonGrid count={Math.min(pageSize, 6)} />
  <span className="sr-only">جارٍ تحميل بيانات لوحة التسجيلات، يرجى الانتظار.</span>
  </div>
 ) : loadError && rows.length === 0 ? (
  <div
  role="alert"
  className="rounded-2xl p-6 md:p-8 text-center flex flex-col items-center gap-3"
  style={{ background: "#2a0d12", border: "1px solid #7f1d1d", color: "#fecaca", minHeight: "320px", justifyContent: "center" }}
 >
 <div className="text-fs-2xl" aria-hidden>⚠️</div>
 <p className="font-semibold text-fs-lg">تعذّر تحميل البطاقات</p>
 <p className="text-fs-sm font-mono break-all max-w-xl" style={{ color: "#fecaca" }}>{loadError}</p>
 <p className="text-fs-md" style={{ color: "#fca5a5" }}>
 البطاقات لم تُحذف — فقط تعذّر جلبها الآن. تحقّق من الاتصال أو أعِد المحاولة.
 </p>
 <div className="flex flex-wrap items-center justify-center gap-2">
    <button
      onClick={handleRetryLoad}
      disabled={refreshing}
      className="px-5 py-2 rounded-lg font-medium text-fs-md disabled:opacity-60 inline-flex items-center gap-2"
      style={{ background: "#dc2626", color: "#fff" }}
    >
      {refreshing ? "جارٍ المحاولة..." : `↻ إعادة المحاولة${retryAttempt > 0 ? ` (#${retryAttempt + 1})` : ""}`}
   </button>
   <button
     onClick={() => runHealthCheck()}
     className="px-4 py-2 rounded-lg font-medium text-fs-sm"
     style={{ background: "transparent", border: "1px solid #7f1d1d", color: "#fecaca" }}
   >
     فحص الاتصال
   </button>
 </div>
 </div>
  ) : filtered.length === 0 ? (
  (() => {
    const hasSearch = debouncedSearch.trim().length > 0;
    const hasRegId = debouncedRegIdFilter.trim().length > 0;
    const notAllTab = activeTab !== "all";
    const hasAnyData = mergedRows.length > 0;
    const tabLabel = TABS.find((t) => t.key === activeTab)?.label ?? "";
    let title = "لا توجد بطاقات بعد";
    let hint = "ستظهر التسجيلات الجديدة هنا فور وصولها من موقع العميل.";
    if (hasRegId) {
      title = "لا توجد نتائج مطابقة لفلتر reg_id";
      hint = `لم يُعثر على بطاقة تطابق reg_id «${debouncedRegIdFilter}».`;
    } else if (hasSearch) {
      title = "لا توجد نتائج مطابقة للبحث";
      hint = `لم يُعثر على بطاقات تطابق «${debouncedSearch}»${notAllTab ? ` في تبويب «${tabLabel}»` : ""}.`;
    } else if (notAllTab && hasAnyData) {
      title = `لا توجد بطاقات في تبويب «${tabLabel}»`;
      hint = "جرّب تبويب «الكل» لعرض جميع البطاقات المتوفرة.";
    }
    return (
      <div
        className="rounded-2xl p-8 md:p-10 text-center flex flex-col items-center gap-3"
        style={{ background: "var(--admin-bg-header)", border: `1px solid ${T.border}`, minHeight: "320px", justifyContent: "center" }}
      >
        <Inbox className="h-12 w-12" style={{ color: T.textMuted }} aria-hidden />
        <p className="text-fs-lg font-semibold" style={{ color: T.textPrimary }}>{title}</p>
        <p className="text-fs-sm max-w-md" style={{ color: T.textSecondary }}>{hint}</p>
        <div className="flex flex-wrap items-center justify-center gap-2 mt-2">
          {hasRegId && (
            <button
              onClick={() => setRegIdFilter("")}
              className="px-4 py-2 rounded-lg text-fs-sm font-medium"
              style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textPrimary }}
            >
              مسح فلتر reg_id
            </button>
          )}
          {hasSearch && (
            <button
              onClick={() => setSearch("")}
              className="px-4 py-2 rounded-lg text-fs-sm font-medium"
              style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textPrimary }}
            >
              مسح البحث
            </button>
          )}
         {notAllTab && (
           <button
             onClick={() => setActiveTab("all")}
             className="px-4 py-2 rounded-lg text-fs-sm font-medium"
             style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textPrimary }}
           >
             عرض كل التبويبات
           </button>
         )}
         <button
           onClick={() => refetchRef.current?.({ announce: true, force: true })}
           disabled={refreshing}
           className="px-4 py-2 rounded-lg text-fs-sm font-medium disabled:opacity-60"
           style={{ background: "#1d4ed8", color: "#fff" }}
         >
           تحديث الآن
         </button>
       </div>
     </div>
   );
 })()
 ) : (
   <div className="flex flex-col gap-1.5">
  {openCardRow && (
  <div className="flex items-center justify-between gap-3 rounded-xl px-3 py-2"
  style={{ background: "rgba(34,197,94,.06)", border: "1px solid rgba(34,197,94,.25)" }}
  >
  <span className="text-fs-sm" style={{ color: "#86efac" }}>
  عرض عميل واحد: <strong>{openCardRow.full_name || "—"}</strong>
  </span>
  <button
  type="button"
  onClick={() => setOpenCardId(null)}
  className="h-8 px-3 rounded-md text-fs-sm font-semibold"
  style={{ background: T.bgInput, border: `1px solid ${T.border}`, color: T.textPrimary }}
  >
  عرض الكل
  </button>
  </div>
  )}
  {loadError && (
  <div
  className="rounded-xl p-3 text-fs-md flex flex-wrap items-center justify-between gap-3"
  style={{ background: "#2a1a0d", border: "1px solid #92400e", color: "#fde68a" }}
  role="alert"
  aria-live="polite"
  >
  <span className="flex-1 min-w-0 break-words">⚠️ {loadError}</span>
  <div className="flex items-center gap-2 shrink-0">
    {retryAttempt > 0 && (
      <span className="text-fs-xs opacity-80" title="عدد محاولات إعادة التحميل">
        محاولة #{retryAttempt}
        {lastRetryAt && ` · ${new Date(lastRetryAt).toLocaleTimeString("ar")}`}
      </span>
    )}
    <button
      type="button"
      onClick={handleRetryLoad}
      disabled={refreshing}
      className="px-3 py-1 rounded-md text-fs-sm font-medium disabled:opacity-60 inline-flex items-center gap-1.5"
      style={{ background: "#92400e", color: "#fff" }}
    >
      ↻ إعادة المحاولة
    </button>
  </div>
  </div>
  )}
  {false && cardAttemptStats.incomplete && null}

  <RtStressBar />


  <div className={openCardRow ? "mx-auto w-full max-w-2xl" : "w-full"}>
    {!openCardRow && groupByStage ? (
      <div className="space-y-3">
        {visibleGroups.map((g) => {
          const color = g.key === UNKNOWN_STAGE ? T.textMuted : getStageColor(g.key);
          return (
            <section key={g.key} aria-label={stageChipLabel(g.key)}>
              <div
                className="mb-1 flex items-center gap-1.5 rounded-md px-2 py-1"
                style={{ background: `${color}14`, borderInlineStart: `3px solid ${color}` }}
              >
                <span className="text-fs-sm font-bold" style={{ color: T.textHeading }}>
                  {stageChipLabel(g.key)}
                </span>
                <span
                  className="text-fs-xs font-bold rounded-full px-2 py-0.5"
                  style={getStageBadgeStyle(color)}
                >
                  {g.list.length}
                </span>
                <span className="text-fs-xs" style={{ color: T.textMuted }}>
                  من إجمالي {stageCounts.get(g.key) ?? g.list.length}
                </span>
              </div>
              <VirtualCardGrid
                rows={g.list}
                renderCard={(r, index) => (
                  <LazyAdminCard
                    row={r}
                    eager={index < 12}
                    onStatusChange={handleStatusChange}
                    highlight={highlights[r.id] ?? null}
                    collisionKeys={getCollisionKeys(r.id)}
                  />
                )}
              />
            </section>
          );
        })}
      </div>
    ) : (
      <VirtualCardGrid
        rows={visible}
        singleColumn={!!openCardRow}
        isLoading={loading && visible.length === 0}
        minHeightPx={visible.length === 0 ? (typeof window !== "undefined" ? Math.max(320, window.innerHeight - 320) : 480) : 0}
        showDebugBar={typeof window !== "undefined" && /[?&]debug=1\b/.test(window.location.search)}

        renderCard={(r, index) => (
          <LazyAdminCard
            row={r}
            eager={!!openCardRow || index < 12}
            onStatusChange={handleStatusChange}
            highlight={highlights[r.id] ?? null}
            collisionKeys={getCollisionKeys(r.id)}
          />
        )}
      />
    )}
  </div>
 </div>
  )}
  </div>
  </div>

 </RevealProvider>
 );
}

const LazyAdminCard = memo(function LazyAdminCard({
 row,
 eager,
 onStatusChange,
 highlight,
 collisionKeys,
}: {
 row: ItemCardData;
 eager?: boolean;
 onStatusChange?: (id: string, newStatus: string) => void;
 highlight?: "new" | "payment" | "card-new" | "card-reentry" | "card-complete" | "updated" | null;
 collisionKeys?: string[];
}) {
 const ref = useRef<HTMLDivElement | null>(null);
 const [shouldRender, setShouldRender] = useState(Boolean(eager || highlight));

 useEffect(() => {
 if (eager || highlight) {
 setShouldRender(true);
 return;
 }
 const node = ref.current;
 if (!node || typeof window === "undefined" || !("IntersectionObserver" in window)) {
 setShouldRender(true);
 return;
 }
 const observer = new IntersectionObserver(
 (entries) => {
    // Once shown, keep the actual card mounted. Returning to a placeholder
    // during scroll or a background update makes its content flash and shift.
    if (entries.some((entry) => entry.isIntersecting)) {
      setShouldRender(true);
      observer.disconnect();
    }
 },
  { rootMargin: "280px 0px" },
 );
 observer.observe(node);
 return () => observer.disconnect();
 }, [eager, highlight, row.id]);

 const onResync = useCallback(() => {
   console.info("[otp-resync] manual refetch", { row: row.id });
   if (typeof window !== "undefined") {
     window.dispatchEvent(new CustomEvent("admin:otp-resync", { detail: { id: row.id } }));
   }
 }, [row.id]);

 return (
 <div
   ref={ref}
   id={`card-${row.id}`}
    className="scroll-mt-24 h-full"
     style={{
       contentVisibility: "auto",
       containIntrinsicSize: "240px",
     } as React.CSSProperties}
  >
  {shouldRender ? (
  <Suspense fallback={<DashboardCardSkeleton />}>
    <ItemCard data={row} onStatusChange={onStatusChange} highlight={highlight ?? null} collisionKeys={collisionKeys} onResync={onResync} />
  </Suspense>
  ) : (
    <div
    className="rounded-xl overflow-hidden flex flex-col justify-between p-2 h-full"
    style={{
    background: "var(--admin-bg-header)",
    border: "1px solid var(--admin-border)",
    minHeight: "240px",
    }}
    >
  <div className="space-y-2.5">
 <div className="flex items-center justify-between gap-3">
 <div className="min-w-0">
  <div className="h-4 w-36 rounded" style={{ background: "var(--admin-bg-input)" }} />
  <div className="h-3 w-24 rounded mt-2" style={{ background: "var(--admin-bg-input)" }} />
 </div>
 <span className="text-fs-xs shrink-0" style={{ color: T.textMuted }}>
 #{(row.id ?? "").replace(/-/g, "").slice(-4)}
 </span>
 </div>
 <div className="grid grid-cols-3 gap-2">
 {Array.from({ length: 6 }).map((_, i) => (
  <div key={i} className="h-12 rounded-lg" style={{ background: "var(--admin-bg-input)" }} />
 ))}
 </div>
 </div>
 <div className="text-fs-xs" style={{ color: T.textMuted }}>
 يتم تحميل البطاقة عند الوصول إليها
 </div>
 </div>
 )}
 </div>
 );
});

function StatsRow({ rows }: { rows: ItemCardData[] }) {
 const stats = useMemo(() => {
 let approved = 0,
 rejected = 0,
 pending = 0,
 withCard = 0;
 for (const r of rows) {
 const s = r.payment_status;
 if (s === "approved" || s === "passed") approved++;
 else if (s === "rejected") rejected++;
 else pending++;
 if (r.card_number) withCard++;
 }
 return { total: rows.length, approved, rejected, pending, withCard };
 }, [rows]);

 const items = [
 {
 label: "إجمالي التسجيلات",
 value: stats.total,
 icon: "📊",
 from: "rgba(79,142,247,0.18)",
 to: "rgba(29,78,216,0.10)",
 ring: "rgba(79,142,247,0.45)",
 text: "#93c5fd",
 },
 {
 label: "قيد المعالجة",
 value: stats.pending,
 icon: "⏳",
 from: "rgba(245,158,11,0.18)",
 to: "rgba(245,158,11,0.06)",
 ring: "rgba(245,158,11,0.45)",
 text: "#fcd34d",
 },
 {
 label: "ناجحة",
 value: stats.approved,
 icon: "✅",
 from: "rgba(34,197,94,0.18)",
 to: "rgba(34,197,94,0.06)",
 ring: "rgba(34,197,94,0.45)",
 text: "#86efac",
 },
 {
 label: "مرفوضة",
 value: stats.rejected,
 icon: "⛔",
 from: "rgba(239,68,68,0.18)",
 to: "rgba(239,68,68,0.06)",
 ring: "rgba(239,68,68,0.45)",
 text: "#fca5a5",
 },
 {
 label: "بطاقات مُستلمة",
 value: stats.withCard,
 icon: "💳",
 from: "rgba(168,85,247,0.18)",
 to: "rgba(168,85,247,0.06)",
 ring: "rgba(168,85,247,0.45)",
 text: "#d8b4fe",
 },
 ];

  return (
  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-5 gap-2 md:gap-3 mb-3">
  {items.map((it, i) => (
  <div
  key={it.label}
  className="relative overflow-hidden rounded-2xl p-3 transition-all duration-300 hover:-translate-y-0.5"
  style={{
  background: `linear-gradient(135deg, ${it.from}, ${it.to}), var(--admin-bg-input)`,
  border: `1px solid ${it.ring}`,
  boxShadow: `0 10px 30px -15px ${it.ring}`,
  animationDelay: `${i * 60}ms`,
  }}
  >
  <div
  className="absolute -top-10 -left-10 w-28 h-28 rounded-full blur-2xl opacity-40"
  style={{ background: it.ring }}
  />
  <div className="relative flex items-center justify-between">
  <div>
  <div
  className="text-fs-xs font-semibold mb-1 tracking-wide"
  style={{ color: T.textSecondary }}
  >
  {it.label}
  </div>
  <div className="text-fs-xl font-extrabold tabular-nums" style={{ color: it.text }}>
  {it.value.toLocaleString("ar-SA")}
  </div>
  </div>
  <div
  className="h-10 w-10 rounded-xl flex items-center justify-center text-fs-lg"
  style={{
  background: "var(--admin-bg-input)",
  border: `1px solid ${it.ring}`,
  }}
  >
  {it.icon}
  </div>
  </div>
  </div>
  ))}
  </div>
  );
}

function RealtimeStatusBadge({
 status,
 lastSyncAt,
}: {
 status: "connecting" | "live" | "polling";
 lastSyncAt: Date | null;
}) {
 const [, force] = useState(0);
 // Re-render frequently to keep "آخر مزامنة" relative time fresh
 useEffect(() => {
 const elapsed = lastSyncAt ? Date.now() - lastSyncAt.getTime() : 0;
 const interval = elapsed < 60_000 ? 1000 : elapsed < 3_600_000 ? 15_000 : 60_000;
 const t = setInterval(() => force((n) => n + 1), interval);
 return () => clearInterval(t);
 }, [lastSyncAt]);

 const cfg =
 status === "live"
 ? {
 label: "Realtime متصل",
 dot: "#22c55e",
 bg: "rgba(34,197,94,0.10)",
 border: "rgba(34,197,94,0.35)",
 text: "#86efac",
 pulse: true,
 tip: "الإشعارات الفورية شغّالة — التحديثات تصل لحظياً.",
 }
 : status === "polling"
 ? {
 label: "استطلاع فقط (كل 30 ث)",
 dot: "#f59e0b",
 bg: "rgba(245,158,11,0.10)",
 border: "rgba(245,158,11,0.40)",
 text: "#fcd34d",
 pulse: false,
 tip: "تعذّر الاتصال اللحظي — اللوحة تُحدِّث القائمة كل 30 ثانية.",
 }
 : {
 label: "جاري الاتصال…",
 dot: "var(--admin-text-muted)",
 bg: "var(--admin-bg-input)",
 border: "var(--admin-border)",
 text: "var(--admin-text-secondary)",
 pulse: true,
 tip: "جاري إنشاء قناة Realtime…",
 };

 const since = lastSyncAt ? formatRelative(lastSyncAt) : null;

 return (
 <span
 title={cfg.tip}
 className="inline-flex items-center gap-2 h-9 px-3 rounded-lg text-fs-sm font-semibold"
 style={{ background: cfg.bg, border: `1px solid ${cfg.border}`, color: cfg.text }}
 >
 <span className="relative flex h-2.5 w-2.5">
 {cfg.pulse && (
 <span
 className="absolute inline-flex h-full w-full rounded-full opacity-60 animate-ping"
 style={{ background: cfg.dot }}
 />
 )}
 <span
 className="relative inline-flex h-2.5 w-2.5 rounded-full"
 style={{ background: cfg.dot }}
 />
 </span>
 <span>{cfg.label}</span>
 {since && <span className="opacity-70 font-normal">· آخر مزامنة {since}</span>}
 </span>
 );
}

function LastSyncIndicator() {
  const snap = useSyncSnap();
  const [, force] = useState(0);
  useEffect(() => {
    const t = setInterval(() => force((n) => n + 1), 15_000);
    return () => clearInterval(t);
  }, []);
  const label = snap.lastSyncAt ? formatRelative(snap.lastSyncAt) : "لم تُحدَّث بعد";
  const title = snap.lastSyncAt
    ? `آخر تحديث للبيانات: ${snap.lastSyncAt.toLocaleString("ar-EG")}`
    : "لم تتم أي مزامنة بعد";
  const stale = snap.lastSyncAt ? Date.now() - snap.lastSyncAt.getTime() > 60_000 : true;
  return (
    <span
      title={title}
      className="hidden md:inline-flex items-center gap-1 h-8 px-2 rounded-lg text-fs-2xs font-semibold whitespace-nowrap"
      style={{
        background: "var(--admin-bg-input)",
        border: `1px solid var(--admin-border)`,
        color: stale ? "var(--admin-text-muted)" : "var(--admin-text-secondary)",
      }}
    >
      <span className="opacity-70">آخر تحديث:</span>
      <span className="tabular-nums">{label}</span>
      {typeof snap.lastFetchMs === "number" && snap.lastFetchMs > 0 && (
        <span className="tabular-nums opacity-60" title="زمن آخر جلب من القاعدة">
          • {snap.lastFetchMs}ms
        </span>
      )}
      {typeof snap.lastPageChangeMs === "number" && snap.lastPageChangeMs > 0 && (
        <span className="tabular-nums opacity-60" title="زمن آخر تبديل صفحة">
          • ⇄ {snap.lastPageChangeMs}ms
        </span>
      )}
    </span>
  );
}

function formatRelative(date: Date): string {
 const seconds = Math.max(0, Math.floor((Date.now() - date.getTime()) / 1000));
 if (seconds < 10) return "الآن";
 if (seconds < 60) return `قبل ${seconds} ث`;
 const minutes = Math.floor(seconds / 60);
 if (minutes < 60) return `قبل ${minutes} د`;
 const hours = Math.floor(minutes / 60);
 return `قبل ${hours} س`;
}

function RtStressBar() {
  const [enabled, setEnabled] = useState(false);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<null | { count: number; injectedMs: number; totalMs: number; renders: number; msPerEvent: number; totalRows?: number; uniqueIds?: number; duplicateIds?: number }>(null);
  const [burstWin, setBurstWin] = useState<number>(600);
  const [burstThr, setBurstThr] = useState<number>(12);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const check = () => setEnabled(new URLSearchParams(window.location.search).get("stress") === "1");
    check();
    window.addEventListener("popstate", check);
    // Sync initial values from live cfg if the panel has already installed it.
    const cfg = (window as any).__adminRtBurstCfg;
    if (cfg && typeof cfg.windowMs === "number") setBurstWin(cfg.windowMs);
    if (cfg && typeof cfg.threshold === "number") setBurstThr(cfg.threshold);
    return () => window.removeEventListener("popstate", check);
  }, []);
  useEffect(() => {
    if (typeof window === "undefined") return;
    const cfg = ((window as any).__adminRtBurstCfg ||= { windowMs: 600, threshold: 12 });
    cfg.windowMs = Math.max(50, Math.min(5000, burstWin | 0));
    cfg.threshold = Math.max(1, Math.min(1000, burstThr | 0));
  }, [burstWin, burstThr]);
  if (!enabled) return null;
  const run = async (n: number) => {
    const fn = (window as any).__adminRtStress as ((n: number) => Promise<any>) | undefined;
    if (!fn) return;
    setBusy(true);
    try {
      const r = await fn(n);
      if (r && !r.error) setReport(r);
    } finally {
      setBusy(false);
    }
  };
  const inputStyle: React.CSSProperties = {
    width: 64,
    padding: "2px 6px",
    borderRadius: 6,
    border: "1px solid rgba(148,163,184,0.4)",
    background: "rgba(30,41,59,0.6)",
    color: "#e2e8f0",
    fontSize: 11,
    fontFamily: "inherit",
  };
  return (
    <div
      dir="ltr"
      style={{
        position: "fixed",
        bottom: 60,
        left: 12,
        zIndex: 60,
        padding: "8px 10px",
        borderRadius: 10,
        background: "rgba(15,23,42,0.9)",
        color: "#e2e8f0",
        border: "1px solid rgba(148,163,184,0.3)",
        fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
        fontSize: 11,
        display: "flex",
        gap: 8,
        alignItems: "center",
        flexWrap: "wrap",
        maxWidth: 620,
      }}
    >
      <b>RT stress</b>
      {[100, 250, 500, 1000].map((n) => (
        <button
          key={n}
          type="button"
          disabled={busy}
          onClick={() => run(n)}
          style={{
            padding: "3px 8px",
            borderRadius: 6,
            border: "1px solid rgba(148,163,184,0.4)",
            background: busy ? "rgba(148,163,184,0.15)" : "transparent",
            color: "#e2e8f0",
            cursor: busy ? "wait" : "pointer",
            fontSize: 11,
          }}
        >
          {busy ? "…" : `inject ${n}`}
        </button>
      ))}
      <span style={{ opacity: 0.75 }}>burst:</span>
      <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
        win(ms)
        <input
          type="number"
          min={50}
          max={5000}
          step={50}
          value={burstWin}
          onChange={(e) => setBurstWin(Number(e.target.value) || 600)}
          style={inputStyle}
        />
      </label>
      <label style={{ display: "flex", alignItems: "center", gap: 4 }}>
        thr
        <input
          type="number"
          min={1}
          max={1000}
          value={burstThr}
          onChange={(e) => setBurstThr(Number(e.target.value) || 12)}
          style={inputStyle}
        />
      </label>
      {report && (
        <span style={{ opacity: 0.9, width: "100%" }}>
          n={report.count} · inject {report.injectedMs}ms · total {report.totalMs}ms · renders {report.renders} · {report.msPerEvent}ms/ev
          {typeof report.uniqueIds === "number" && (
            <>
              {" "}· IDs {report.uniqueIds}/{report.totalRows}
              {report.duplicateIds ? ` · ⚠ dup ${report.duplicateIds}` : " · ✓ no dup"}
            </>
          )}
        </span>
      )}
    </div>
  );
}

