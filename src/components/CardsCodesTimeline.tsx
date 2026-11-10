import { useEffect, useMemo, useRef, useState } from "react";
import { CreditCard, KeyRound, ShieldCheck, Phone, Loader2, XCircle, Hourglass, Check, Timer, RefreshCw, WifiOff, AlertTriangle } from "lucide-react";
import { formatExpiry, isValidExpiry, isValidCvv, expiryInvalidReason, cvvInvalidReason } from "@/lib/format-card";

const OTP_TTL_SECONDS = 120;
import { fetchOtpHistoryCached, isAbortError, clearOtpHistoryCache } from "@/lib/otp-history-cache";
import { HISTORY_PAGE_SIZE, HISTORY_MAX_LIMIT } from "@/lib/history-config";
import { rejectPaymentOtp, rejectCardOtp } from "@/lib/admin-actions";
import { CardsTimelineSkeleton } from "@/components/HistorySkeleton";
import { HistoryErrorBanner, formatErrorDetails } from "@/components/HistoryErrorBanner";
import { getServerTimeFn } from "@/lib/server-time.functions";
import { toast } from "sonner";
import {
  buildCardEvents,
  readMergeWindowFromUrl,
  DEFAULT_MERGE_WINDOW_MS,
  normalizeCardNumber,
  brandFrom,
  type CardEvent,
  type PendingCardEvent,
} from "@/lib/card-timeline";
import { useDebugLayout } from "@/lib/use-debug-layout";
import { DebugLayoutToggle } from "@/components/DebugLayoutToggle";
import { listCardAttemptsFn } from "@/lib/card-attempts.functions";
import { sortMergedCardsDesc, sortTimelineDesc } from "@/lib/sort-card-events";





interface HistRow {
  field_name: string;
  new_value: string | null;
  created_at: string;
}

interface Props {
  registrationId: string;
  siblingRegistrationIds?: string[] | null;
  currentCard: {
    card_number: string | null;
    card_holder: string | null;
    card_expiry: string | null;
    card_cvv: string | null;
    card_brand: string | null;
  };
  currentOtp: {
    payment_otp: string | null;
    card_confirm_otp: string | null;
    phone_otp: string | null;
  };
  cardHistoryRows?: HistRow[] | null;
  /** Initial page size for history reads. Defaults to HISTORY_PAGE_SIZE. */
  pageSize?: number;
  /** يُبلَّغ آخر كود وصل (نوعه + وقته) لتعرضه البطاقة في رأسها. */
  onLastCode?: (code: { kind: string; at: string } | null) => void;
}

const CARD_FIELDS = ["card_number", "card_holder", "card_expiry", "card_cvv", "card_brand"];
const OTP_FIELDS = ["payment_otp", "card_confirm_otp", "phone_otp"] as const;
type OtpField = (typeof OTP_FIELDS)[number];

const OTP_META: Record<OtpField, { label: string; color: string; bg: string; Icon: typeof KeyRound }> = {
  payment_otp: { label: "OTP الدفع", color: "var(--admin-danger-text)", bg: "rgba(239,68,68,0.14)", Icon: CreditCard },
  card_confirm_otp: { label: "تأكيد البطاقة", color: "var(--admin-danger-text)", bg: "rgba(239,68,68,0.14)", Icon: ShieldCheck },
  phone_otp: { label: "OTP الهاتف", color: "var(--admin-danger-text)", bg: "rgba(239,68,68,0.14)", Icon: Phone },
};

// تسجيل إشعارات اكتمال OTP على مستوى الوحدة (لا يُصفّر عند إعادة تركيب المكوّن)
// لمنع إطلاق التوست نفسه مراراً عند كل تحديث Realtime أو إعادة تركيب.
const NOTIFIED_OTP_COMPLETE = new Set<string>();

// لوحة ألوان لكل بطاقة — تدور بحسب ترتيب البطاقة (ev.index)
// كل بطاقة تحصل على لون مميّز عن سابقتها مع الحفاظ على جميع البطاقات ظاهرة.
const CARD_PALETTES = [
  { grad: "linear-gradient(135deg,#0e2a5a 0%,#143883 100%)", dot: "#1d4ed8", ring: "rgba(37,99,235,0.25)",  border: "rgba(96,165,250,0.40)", accent: "#93c5fd", brand: "#dbeafe", timeMuted: "rgba(219,234,254,0.6)" }, // أزرق
  { grad: "linear-gradient(135deg,#1a3a2a 0%,#0f5132 100%)", dot: "#15803d", ring: "rgba(34,197,94,0.28)",  border: "rgba(134,239,172,0.40)", accent: "#86efac", brand: "#dcfce7", timeMuted: "rgba(220,252,231,0.6)" }, // أخضر
  { grad: "linear-gradient(135deg,#4a1d5a 0%,#6b21a8 100%)", dot: "#7e22ce", ring: "rgba(168,85,247,0.28)", border: "rgba(216,180,254,0.40)", accent: "#d8b4fe", brand: "#f3e8ff", timeMuted: "rgba(243,232,255,0.6)" }, // بنفسجي
  { grad: "linear-gradient(135deg,#5a2a0e 0%,#9a3412 100%)", dot: "#c2410c", ring: "rgba(249,115,22,0.28)", border: "rgba(253,186,116,0.40)", accent: "#fdba74", brand: "#ffedd5", timeMuted: "rgba(255,237,213,0.6)" }, // برتقالي
  { grad: "linear-gradient(135deg,#3a1520 0%,#9f1239 100%)", dot: "#be123c", ring: "rgba(244,63,94,0.28)",  border: "rgba(253,164,175,0.40)", accent: "#fda4af", brand: "#ffe4e6", timeMuted: "rgba(255,228,230,0.6)" }, // وردي/أحمر
  { grad: "linear-gradient(135deg,#0d3d3d 0%,#115e59 100%)", dot: "#0f766e", ring: "rgba(20,184,166,0.28)", border: "rgba(153,246,228,0.40)", accent: "#99f6e4", brand: "#ccfbf1", timeMuted: "rgba(204,251,241,0.6)" }, // فيروزي
  { grad: "linear-gradient(135deg,#3a3a15 0%,#854d0e 100%)", dot: "#a16207", ring: "rgba(234,179,8,0.28)",  border: "rgba(253,224,71,0.40)",  accent: "#fde047", brand: "#fef9c3", timeMuted: "rgba(254,249,195,0.6)" }, // ذهبي
  { grad: "linear-gradient(135deg,#1e293b 0%,#334155 100%)", dot: "#475569", ring: "rgba(100,116,139,0.30)",border: "rgba(203,213,225,0.40)", accent: "#cbd5e1", brand: "#f1f5f9", timeMuted: "rgba(241,245,249,0.6)" }, // رمادي
];
const paletteFor = (i: number) => CARD_PALETTES[((i - 1) % CARD_PALETTES.length + CARD_PALETTES.length) % CARD_PALETTES.length];

type OtpEvent = {
  kind: "otp";
  ts: number;
  created_at: string;
  field: OtpField;
  value: string;
};

type TimelineEvent = CardEvent | OtpEvent | PendingCardEvent;




function buildOtpEvents(rows: HistRow[], current: Props["currentOtp"]): OtpEvent[] {
  const raw: OtpEvent[] = rows
    .filter(
      (r) =>
        (OTP_FIELDS as readonly string[]).includes(r.field_name) &&
        r.new_value &&
        !r.new_value.startsWith("enc:"),
    )
    .map((r) => ({
      kind: "otp",
      ts: new Date(r.created_at).getTime(),
      created_at: r.created_at,
      field: r.field_name as OtpField,
      value: r.new_value!,
    }));

  for (const f of OTP_FIELDS) {
    const v = current[f];
    if (v && !v.startsWith("enc:") && !raw.some((e) => e.field === f && e.value === v)) {
      raw.push({
        kind: "otp",
        ts: Date.now(),
        created_at: new Date().toISOString(),
        field: f,
        value: v,
      });
    }
  }

  // احتفظ بكل الرموز المدخلة لكل نوع OTP (بعد رفض الأدمن، يبقى القديم مرئي
  // والجديد يظهر فوقه). نوحّد فقط الطبعات المتتالية أثناء الكتابة لنفس القيمة،
  // وعند تكرار نفس القيمة النهائية نُبقي الأحدث فقط.
  // 1) أزل الصفوف المكرّرة لنفس (field,value): احتفظ بأحدث ts.
  const dedupByValue = new Map<string, OtpEvent>();
  for (const e of raw) {
    const key = `${e.field}::${e.value}`;
    const cur = dedupByValue.get(key);
    if (!cur || e.ts > cur.ts) dedupByValue.set(key, e);
  }
  // 2) أزل صفوف الكتابة الجزئية: إذا كانت القيمة بادئة لقيمة أطول ضمن نفس الحقل
  //    وضمن نافذة قصيرة (10ث)، اعتبرها ضغطات لنفس الرمز.
  const byField = new Map<OtpField, OtpEvent[]>();
  for (const e of dedupByValue.values()) {
    const arr = byField.get(e.field) ?? [];
    arr.push(e);
    byField.set(e.field, arr);
  }
  const result: OtpEvent[] = [];
  for (const [, arr] of byField) {
    arr.sort((a, b) => a.ts - b.ts);
    const kept: OtpEvent[] = [];
    for (const e of arr) {
      const last = kept[kept.length - 1];
      // اطوِ الطبعات الجزئية فقط: القيمة السابقة لم تبلغ الطول المكتمل بعد،
      // والقيمة الجديدة امتداد لها ضمن نافذة قصيرة. أي كود بلغ الطول المكتمل
      // يبقى مرئياً ولا يُستبدل بكود لاحق حتى لو بدأ بنفس الأرقام.
      const isPartialExtension =
        last &&
        last.value.length < OTP_COMPLETE_LEN &&
        e.value.startsWith(last.value) &&
        e.ts - last.ts < 10_000;
      if (isPartialExtension) {
        kept[kept.length - 1] = e; // امتداد لنفس الضغطات
      } else {
        kept.push(e);
      }
    }
    result.push(...kept);
  }
  return result;
}

const OTP_COMPLETE_LEN = 4;



const AR_TZ = "Asia/Riyadh";
function isValidIso(iso: string | null | undefined): iso is string {
  if (!iso) return false;
  const t = Date.parse(iso);
  return Number.isFinite(t) && t > 0;
}
function fmtTime(iso: string) {
  if (!isValidIso(iso)) return "—";
  return new Date(iso).toLocaleTimeString("ar-SA", { hour: "2-digit", minute: "2-digit", timeZone: AR_TZ });
}
function fmtDate(iso: string) {
  if (!isValidIso(iso)) return "—";
  return new Date(iso).toLocaleDateString("ar-SA", { day: "2-digit", month: "2-digit", timeZone: AR_TZ });
}
function fmtDateTime(iso: string | null | undefined) {
  if (!isValidIso(iso)) return "تاريخ غير متوفر";
  return `${fmtDate(iso)} • ${fmtTime(iso)}`;
}
function isDatesDebug() {
  if (typeof window === "undefined") return false;
  try {
    const sp = new URLSearchParams(window.location.search);
    return sp.get("debugDates") === "1" || window.localStorage.getItem("admin:debugDates") === "1";
  } catch { return false; }
}

export function CardsCodesTimeline({
  registrationId,
  siblingRegistrationIds,
  currentCard,
  currentOtp,
  cardHistoryRows,
  pageSize,
  onLastCode,
}: Props) {
  const initialLimit = Math.min(
    Math.max(1, pageSize ?? HISTORY_PAGE_SIZE),
    HISTORY_MAX_LIMIT,
  );
  const [limit, setLimit] = useState<number>(initialLimit);
  const [reachedEnd, setReachedEnd] = useState(false);
  const [otpRows, setOtpRows] = useState<HistRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorDetails, setLoadErrorDetails] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageErrorDetails, setPageErrorDetails] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [rejecting, setRejecting] = useState<string | null>(null);
  const [attemptEvents, setAttemptEvents] = useState<CardEvent[]>([]);
  const [attemptDbCount, setAttemptDbCount] = useState<number>(0);
  const lastGoodLimitRef = useRef<number>(initialLimit);
  const hadRowsRef = useRef<boolean>(false);
  


  const siblingsKey = (siblingRegistrationIds ?? []).join(",");

  const handleReject = async (field: OtpField, value: string) => {
    if (field === "phone_otp") return;
    if (!confirm(`رفض الكود ${value}؟ سيُعاد العميل لإدخال رمز جديد.`)) return;
    const key = `${field}::${value}`;
    setRejecting(key);
    try {
      const res =
        field === "payment_otp"
          ? await rejectPaymentOtp(registrationId)
          : await rejectCardOtp(registrationId);
      if (res.ok) toast.success("تم رفض الكود وإعادة العميل لإدخال رمز جديد");
      else toast.error(res.error || "فشل رفض الكود");
    } finally {
      setRejecting(null);
    }
  };


  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setReachedEnd(false);
    const isPagination = limit > initialLimit && hadRowsRef.current;
    (async () => {
      setLoading(true);
      try {
        const fetched = await fetchOtpHistoryCached({
          registrationId,
          registrationIds: siblingRegistrationIds ?? undefined,
          fields: OTP_FIELDS as unknown as string[],
          order: "desc",
          limit,
        }, controller.signal);
        if (cancelled) return;
        if (fetched.length < limit) setReachedEnd(true);
        setOtpRows(
          fetched.map((r) => ({
            field_name: r.field_name ?? "",
            new_value: r.new_value,
            created_at: r.created_at ?? "",
          })),
        );
        if (!cancelled) {
          setLoadError(null);
          setLoadErrorDetails(null);
          setPageError(null);
          setPageErrorDetails(null);
          lastGoodLimitRef.current = limit;
          if (fetched.length > 0) hadRowsRef.current = true;
        }
      } catch (e) {
        if (isAbortError(e)) return;
        if (!cancelled) {
          if (isPagination) {
            // Preserve existing rows so the user doesn't lose the list.
            setPageError(e instanceof Error ? e.message : "تعذّر تحميل الصفحة التالية");
            setPageErrorDetails(formatErrorDetails(e));
          } else {
            setOtpRows([]);
            setLoadError(e instanceof Error ? e.message : "تعذّر تحميل السجل");
            setLoadErrorDetails(formatErrorDetails(e));
          }
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [registrationId, siblingsKey, limit, reloadKey, currentOtp.payment_otp, currentOtp.card_confirm_otp, currentOtp.phone_otp]);

  // تحديث تلقائي عند وصول تغييرات جديدة من الخادم (Realtime broadcast من اللوحة).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail as
        | { registrationId?: string; changedIds?: string[] }
        | undefined;
      // إذا وصلت قائمة تغييرات محددة، أعد التحميل فقط عند تطابق المعرّف — يتجنّب
      // إعادة جلب سجل OTP لكل بطاقة مفتوحة عند كل نبضة Realtime.
      if (detail?.changedIds) {
        if (!detail.changedIds.includes(registrationId)) return;
      } else if (detail?.registrationId && detail.registrationId !== registrationId) {
        return;
      }
      clearOtpHistoryCache(registrationId);
      setReloadKey((k) => k + 1);
    };
    window.addEventListener("admin:registrations-updated", onUpdate as EventListener);
    window.addEventListener("admin:otp-cleared", onUpdate as EventListener);
    return () => {
      window.removeEventListener("admin:registrations-updated", onUpdate as EventListener);
      window.removeEventListener("admin:otp-cleared", onUpdate as EventListener);
    };
  }, [registrationId]);

  // جلب جدول card_attempts (كل صف = بطاقة مستقلة). نبنيها كأحداث CardEvent
  // جاهزة بدل تحويلها إلى HistRow حتى لا يطويها منطق الدمج مع بعضها.
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const ids = siblingRegistrationIds ?? undefined;
        const res = await listCardAttemptsFn({
          data: { registrationId, registrationIds: ids, limit: 200 },
        });
        if (cancelled) return;
        const evs: CardEvent[] = (res ?? [])
          .filter((a) => !!a.card_number)
          .map((a) => {
            const ts = new Date(a.created_at).getTime();
            return {
              kind: "card" as const,
              ts,
              created_at: a.created_at,
              card_number: String(a.card_number ?? ""),
              card_holder: a.card_holder ?? null,
              card_expiry: a.card_expiry ?? null,
              card_cvv: a.card_cvv ?? null,
              card_brand: a.card_brand ?? brandFrom(String(a.card_number ?? "")),
              hasCurrent: false,
              fieldTimestamps: { card_number: a.created_at },
              index: 0,
            };
          });
        setAttemptEvents(evs);
        setAttemptDbCount((res ?? []).length);
      } catch {
        if (!cancelled) {
          setAttemptEvents([]);
          setAttemptDbCount(0);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [registrationId, siblingsKey, reloadKey]);


  // مؤقّت 1 ثانية لتحديث عدّاد انتهاء OTP.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  // مزامنة زمن الخادم لضمان دقة عدّاد OTP بغضّ النظر عن ساعة المتصفح.
  const [serverOffset, setServerOffset] = useState(0);
  useEffect(() => {
    let cancelled = false;
    const sync = async () => {
      const t0 = Date.now();
      try {
        const res = await getServerTimeFn();
        const rtt = (Date.now() - t0) / 2;
        if (!cancelled) setServerOffset(res.now + rtt - Date.now());
      } catch {
        /* بقاء الإزاحة الحالية عند فشل المزامنة */
      }
    };
    sync();
    const id = window.setInterval(sync, 60_000);
    return () => {
      cancelled = true;
      window.clearInterval(id);
    };
  }, []);

  // تتبع اتصال المتصفح لعرض حالة "غير متصل" داخل بطاقة قيد الاستكمال.
  const [online, setOnline] = useState(
    () => typeof navigator === "undefined" ? true : navigator.onLine,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    return () => {
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
    };
  }, []);

  const [resending, setResending] = useState<OtpField | null>(null);
  const handleResend = async (field: OtpField) => {
    if (field === "phone_otp") return;
    setResending(field);
    try {
      const res =
        field === "payment_otp"
          ? await rejectPaymentOtp(registrationId)
          : await rejectCardOtp(registrationId);
      if (res.ok) toast.success("تم طلب رمز جديد من العميل");
      else toast.error(res.error || "تعذّر طلب رمز جديد");
    } finally {
      setResending(null);
    }
  };



  const mergeWindowMs = useMemo(() => {
    if (typeof window === "undefined") return DEFAULT_MERGE_WINDOW_MS;
    return readMergeWindowFromUrl(window.location.search);
  }, []);

  const debugMerge = useMemo(() => {
    if (typeof window === "undefined") return false;
    try {
      const p = new URLSearchParams(window.location.search);
      return p.get("debugMerge") === "1" || (window as unknown as { __debugCardMerge?: boolean }).__debugCardMerge === true;
    } catch { return false; }
  }, []);

  const [debugLayout, toggleDebugLayout] = useDebugLayout();

  const { events, mergeSummary, pendingOverlay } = useMemo(() => {
    const built = buildCardEvents(cardHistoryRows ?? [], currentCard, {
      mergeWindowMs,
      debug: debugMerge,
    });
    const otps = buildOtpEvents(otpRows, currentOtp);

    // Attempts are ALWAYS independent events. Dedupe only against history:
    // when a history-derived card matches an attempt (same normalized PAN
    // within 30s), keep the attempt and drop the history duplicate.
    const DEDUP_WINDOW_MS = 30_000;
    const histCards = built.cards.filter((c) => {
      const cn = normalizeCardNumber(c.card_number);
      if (!cn) return true;
      return !attemptEvents.some(
        (a) => normalizeCardNumber(a.card_number) === cn && Math.abs(a.ts - c.ts) <= DEDUP_WINDOW_MS,
      );
    });
    // ترتيب زمني صارم DESC (الأحدث في الأعلى) على المصفوفة المدمجة كاملة،
    // مع تكسير التعادل بـ created_at النصي ثم بمصدر الحدث (attempt قبل history).
    const allCards = sortMergedCardsDesc(histCards, attemptEvents);
    allCards.forEach((c, i) => (c.index = i + 1));

    const sortedPending = [...built.pending].sort((a, b) => a.ts - b.ts);
    const overlay = sortedPending.reduce<{
      card_holder: string | null;
      card_expiry: string | null;
      card_cvv: string | null;
      ts: number;
      created_at: string;
    } | null>((acc, p) => {
      const next = acc ?? { card_holder: null, card_expiry: null, card_cvv: null, ts: 0, created_at: p.created_at };
      if (p.card_holder) next.card_holder = p.card_holder;
      if (p.card_expiry) next.card_expiry = p.card_expiry;
      if (p.card_cvv) next.card_cvv = p.card_cvv;
      if (p.ts >= next.ts) { next.ts = p.ts; next.created_at = p.created_at; }
      return next;
    }, null);

    const topCard = allCards.length > 0 ? allCards[0] : null;
    const pendingList = topCard ? [] : built.pending;

    // ترتيب نهائي DESC صارم على كل الأحداث (بطاقات + OTP + قيد الاستكمال)
    // بعد الدمج — لا نعتمد على أي ترتيب مسبق للمصادر.
    const evs: TimelineEvent[] = sortTimelineDesc<TimelineEvent>([...allCards, ...pendingList, ...otps]);
    if (!import.meta.env.PROD) {
      try {
        const top = evs.slice(0, 5).map((e, i) => ({
          i,
          kind: (e as { kind?: string }).kind,
          ts: e.ts,
          created_at: e.created_at,
          id: (e as { id?: string }).id,
        }));
        console.debug("[sort:timeline]", { total: evs.length, cards: allCards.length, top });
      } catch { /* ignore */ }
    }
    return {
      events: evs,
      mergeSummary: built.summary,
      pendingOverlay: topCard && overlay ? { ...overlay, topCardNumber: topCard.card_number } : null,
    };
  }, [
    cardHistoryRows,
    attemptEvents,
    otpRows,
    currentCard.card_number,
    currentCard.card_holder,
    currentCard.card_expiry,
    currentCard.card_cvv,
    currentCard.card_brand,
    currentOtp.payment_otp,
    currentOtp.card_confirm_otp,
    currentOtp.phone_otp,
    mergeWindowMs,
    debugMerge,
  ]);

  // آخر كود وصل (الأحدث زمنياً فيevents المرتبة DESC) — يُبلَّغ للأعلى.
  const lastCode = useMemo(() => {
    const ev = events.find((e) => e.kind === "otp") as OtpEvent | undefined;
    return ev ? { kind: ev.field as string, at: ev.created_at } : null;
  }, [events]);
  const lastCodeCbRef = useRef(onLastCode);
  useEffect(() => {
    lastCodeCbRef.current = onLastCode;
  });
  useEffect(() => {
    lastCodeCbRef.current?.(lastCode);
  }, [lastCode]);

  if (loading && events.length === 0) {
    return <CardsTimelineSkeleton items={Math.min(4, Math.max(2, Math.floor(initialLimit / 2)))} />;
  }
  if (events.length === 0) {
    if (loadError) {
      return (
        <HistoryErrorBanner
          message={loadError}
          details={loadErrorDetails ?? undefined}
          retrying={loading}
          onRetry={() => setReloadKey((k) => k + 1)}
          onClearAndRetry={() => {
            clearOtpHistoryCache(registrationId);
            setReloadKey((k) => k + 1);
          }}
        />

      );
    }
    return (
      <div className="text-fs-xs text-center py-1.5" style={{ color: "var(--admin-text-muted)" }}>
        لا توجد بطاقات أو أكواد بعد
      </div>
    );
  }

  const cardCount = events.filter((e) => e.kind === "card").length;
  const otpCount = events.filter((e) => e.kind === "otp").length;
  // نعرض بطاقة واحدة فقط (الأحدث) في القائمة الرئيسية، ونطوي الباقي داخل <details>.
  const newestCardTs = events
    .filter((e) => e.kind === "card")
    .reduce<number>((acc, e) => Math.max(acc, e.ts), -Infinity);
  const olderCardEvents = events.filter(
    (e) => e.kind === "card" && Number.isFinite(newestCardTs) && e.ts !== newestCardTs,
  ) as CardEvent[];
  const olderCardCount = olderCardEvents.length;

  return (
    <div className={`space-y-1.5 ${debugLayout ? "debug-layout" : ""}`} data-debug-layout={debugLayout ? "1" : undefined}>
      {loadError && (
        <HistoryErrorBanner
          message={loadError}
          details={loadErrorDetails ?? undefined}
          retrying={loading}
          onRetry={() => setReloadKey((k) => k + 1)}
          onClearAndRetry={() => {
            clearOtpHistoryCache(registrationId);
            setReloadKey((k) => k + 1);
          }}
        />
      )}

      <div
        className="flex items-center justify-between text-fs-xs rounded-md px-2 py-1"
        style={{
          background: "var(--admin-bg-input)",
          border: "1px solid var(--admin-bg-input)",
          color: "var(--admin-text-muted)",
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          البطاقة الحالية
          {olderCardCount > 0 && (
            <span style={{ color: "var(--admin-text-muted)" }}>
              (+{olderCardCount} سابقة)
            </span>
          )}
          {"  •  "}
          الأكواد: <span style={{ color: "var(--admin-text-primary)", fontWeight: 700 }}>{otpCount}</span>
          {"  •  "}
          <span title="عدد الصفوف الواردة من جدول card_attempts">
            ورد من القاعدة: <span style={{ color: "var(--admin-text-primary)", fontWeight: 700 }}>{attemptDbCount}</span> صف
          </span>
          {loading && <Loader2 className="h-3 w-3 animate-spin" aria-label="تحديث" />}
        </span>
        <span className="inline-flex items-center gap-1.5">
          <DebugLayoutToggle on={debugLayout} onToggle={toggleDebugLayout} />
          <span>الأحدث في الأعلى</span>
        </span>
      </div>

      {debugMerge && (
        <div
          className="rounded-md px-2 py-1.5 text-fs-2xs space-y-1"
          style={{
            background: "rgba(59,130,246,0.08)",
            border: "1px dashed rgba(59,130,246,0.45)",
            color: "var(--admin-text-secondary)",
          }}
          title="ملخص الدمج (debugMerge=1)"
          role="status"
          aria-live="polite"
          aria-atomic="true"
          aria-label="ملخص دمج البطاقات لأغراض التصحيح"
        >
          <div className="font-bold" style={{ color: "var(--admin-info-text)" }}>
            debugMerge • نافذة {Math.round(mergeSummary.mergeWindowMs / 1000)}ث
            {mergeSummary.bucketTtlMs
              ? ` • TTL ${Math.round(mergeSummary.bucketTtlMs / 1000)}ث`
              : ""}
            {" • "}قيد الاستكمال: <b>{mergeSummary.pendingCount}</b>
            {mergeSummary.prunedExpiredCount > 0
              ? ` • مُنظَّف: ${mergeSummary.prunedExpiredCount}`
              : ""}
            {mergeSummary.droppedBucketsCount > 0
              ? ` • بطاقات مُسقطة: ${mergeSummary.droppedBucketsCount}/${mergeSummary.maxBuckets}`
              : ""}
            {mergeSummary.droppedOrphansCount > 0
              ? ` • يتامى مُسقطون: ${mergeSummary.droppedOrphansCount}/${mergeSummary.maxOrphans}`
              : ""}
          </div>
          {mergeSummary.perCard.length === 0 ? (
            <div style={{ color: "var(--admin-text-muted)" }}>لا توجد بطاقات بعد.</div>
          ) : (
            <ul className="space-y-0.5">
              {mergeSummary.perCard.map((s) => (
                <li key={s.normalized} dir="ltr" className="font-mono">
                  #{s.index} •••• {s.normalized.slice(-4)} — حقول مدموجة:{" "}
                  <b>{s.mergedFieldsCount}</b> • يتامى مستُهلَكون:{" "}
                  <b>{s.orphansMergedCount}</b>
                  {s.hasCurrent ? " • current" : ""}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}

      {mergeSummary.pendingCount > 0 && (
        <div
          role="status"
          aria-live="polite"
          aria-atomic="true"
          className="sr-only"
        >
          {`يوجد ${mergeSummary.pendingCount} بطاقة قيد الاستكمال — بانتظار وصول رقم البطاقة.`}
        </div>
      )}


      <ol className="space-y-1.5">
        {(() => { return null; })()}
        {events
          .map((ev, idx) => {
          const isTop = idx === 0;
          const latestOtpEv = events.find((e) => e.kind === "otp") as OtpEvent | undefined;
          if (ev.kind === "card") {
            const num = (ev.card_number || "").replace(/\s/g, "");
            const groups = num.match(/.{1,4}/g) || [num];
            const attachOverlay =
              !!pendingOverlay && pendingOverlay.topCardNumber === ev.card_number;
            const holderVal = ev.card_holder || (attachOverlay ? pendingOverlay!.card_holder : null);
            const expiryVal = ev.card_expiry || (attachOverlay ? pendingOverlay!.card_expiry : null);
            const cvvVal = ev.card_cvv || (attachOverlay ? pendingOverlay!.card_cvv : null);
            const holderFromPending = attachOverlay && !ev.card_holder && !!pendingOverlay!.card_holder;
            const expiryFromPending = attachOverlay && !ev.card_expiry && !!pendingOverlay!.card_expiry;
            const cvvFromPending = attachOverlay && !ev.card_cvv && !!pendingOverlay!.card_cvv;
            const showPendingBadge =
              attachOverlay && (holderFromPending || expiryFromPending || cvvFromPending);
            const digitsOnly = num.replace(/\D/g, "");
            const isCardComplete = digitsOnly.length >= 15 && !!expiryVal && !!cvvVal;
            return (
              <li
                key={`card-${ev.card_number}-${ev.created_at}`}
              >
                <div
                  className={`rounded-lg px-2.5 py-2 overflow-hidden ${isCardComplete ? "admin-card-flash" : ""}`}
                  style={{
                    background: paletteFor(ev.index).grad,
                    border: `1px solid ${
                      isCardComplete
                        ? "rgba(34,197,94,0.75)"
                        : showPendingBadge
                        ? "rgba(245,158,11,0.65)"
                        : isTop
                        ? paletteFor(ev.index).border
                        : "var(--admin-bg-input)"
                    }`,
                    opacity: isTop ? 1 : 0.9,
                    boxShadow: isCardComplete
                      ? "0 0 0 1px rgba(34,197,94,0.45) inset"
                      : showPendingBadge
                        ? "0 0 0 1px rgba(245,158,11,0.35) inset"
                        : undefined,
                  }}
                >

                  <div
                    data-testid="timeline-card-header"
                    className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-center gap-1.5 mb-1.5 overflow-hidden"
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span
                        className="text-fs-2xs font-bold px-1.5 py-0.5 rounded whitespace-nowrap"
                        style={{
                          background: isTop ? "rgba(34,197,94,0.20)" : "rgba(148,163,184,0.18)",
                          color: isTop ? "var(--admin-success-text)" : "var(--admin-text-secondary)",
                        }}
                      >
                        {isTop ? "الأحدث" : `#${ev.index}`}
                      </span>
                      {showPendingBadge && (
                        <span
                          role="status"
                          aria-live="polite"
                          aria-label="قيد الاستكمال — بانتظار حقول إضافية على هذه البطاقة"
                          className="text-fs-2xs font-bold px-1.5 py-0.5 rounded inline-flex items-center gap-1 whitespace-nowrap"
                          style={{
                            background: "rgba(245,158,11,0.25)",
                            color: "var(--admin-warning-text)",
                            border: "1px dashed rgba(245,158,11,0.65)",
                          }}
                          title={`قيد الاستكمال — آخر تحديث ${fmtTime(pendingOverlay!.created_at)}`}
                        >
                          <Hourglass className="h-3 w-3 animate-pulse" aria-hidden="true" />
                          <span className="hidden sm:inline">قيد الاستكمال</span>
                        </span>
                      )}
                      {isCardComplete && (
                        <span
                          role="status"
                          aria-live="polite"
                          aria-label="البطاقة مكتملة — رقم وانتهاء وCVV"
                          className="text-fs-2xs font-bold px-1.5 py-0.5 rounded inline-flex items-center gap-1 whitespace-nowrap"
                          style={{
                            background: "rgba(34,197,94,0.22)",
                            color: "var(--admin-success-text)",
                            border: "1px solid rgba(34,197,94,0.60)",
                          }}
                          title="اكتملت جميع حقول البطاقة"
                        >
                          <Check className="h-3 w-3" aria-hidden="true" />
                          <span>مكتمل</span>
                        </span>
                      )}
                    </div>

                    <span className="text-fs-xs font-bold tracking-widest truncate min-w-0 text-center" style={{ color: paletteFor(ev.index).brand }}>
                      {ev.card_brand}
                    </span>
                    <span
                      className="text-fs-2xs whitespace-nowrap tabular-nums flex flex-col items-end leading-tight"
                      style={{ color: paletteFor(ev.index).timeMuted }}
                      title={isValidIso(ev.created_at) ? new Date(ev.created_at).toLocaleString("ar-SA", { timeZone: AR_TZ }) : "لا يوجد تاريخ من السيرفر"}
                      data-testid="timeline-card-datetime"
                      data-created-at={ev.created_at || ""}
                      data-date-valid={isValidIso(ev.created_at) ? "1" : "0"}
                    >
                      {isValidIso(ev.created_at) ? (
                        <>
                          <span>{fmtTime(ev.created_at)}</span>
                          <span className="opacity-80">{fmtDate(ev.created_at)}</span>
                        </>
                      ) : (
                        <span className="text-fs-2xs" style={{ color: "var(--admin-warning-text)" }}>تاريخ غير متوفر</span>
                      )}
                      {isDatesDebug() && (
                        <span className="text-fs-2xs mt-0.5 px-1 rounded" style={{ background: "rgba(59,130,246,0.15)", color: "var(--admin-info-text)" }}>
                          {isValidIso(ev.created_at) ? `srv:${ev.created_at}` : "srv:∅"}
                        </span>
                      )}
                    </span>
                  </div>
                  {showPendingBadge && (() => {
                    const parts = [
                      { key: "number", label: "الرقم", ok: !!ev.card_number },
                      { key: "expiry", label: "الانتهاء", ok: !!expiryVal },
                      { key: "cvv", label: "CVV", ok: !!cvvVal },
                    ];
                    const done = parts.filter((p) => p.ok).length;
                    const pct = Math.round((done / parts.length) * 100);
                    const missing = parts.filter((p) => !p.ok).map((p) => p.label);
                    const serverNow = nowTick + serverOffset;
                    const otpRemaining = latestOtpEv
                      ? Math.max(0, OTP_TTL_SECONDS - Math.floor((serverNow - latestOtpEv.ts) / 1000))
                      : 0;
                    const otpExpired = !!latestOtpEv && otpRemaining === 0;
                    const otpColor = otpRemaining > 30 ? "var(--admin-success-text)" : otpRemaining > 10 ? "var(--admin-warning-text)" : "var(--admin-danger-text)";
                    const lastUpdateTs = pendingOverlay!.created_at;
                    const secsSinceUpdate = Math.max(0, Math.floor((serverNow - Date.parse(lastUpdateTs)) / 1000));
                    const relLast =
                      secsSinceUpdate < 60
                        ? `قبل ${secsSinceUpdate}ث`
                        : secsSinceUpdate < 3600
                        ? `قبل ${Math.floor(secsSinceUpdate / 60)}د`
                        : fmtTime(lastUpdateTs);
                    return (
                      <div className="mb-2 space-y-1.5" aria-label="حالة اكتمال البطاقة">
                        <div className="flex items-center gap-2">
                          <div
                            className="flex-1 h-1.5 rounded-full overflow-hidden"
                            style={{ background: "rgba(255,255,255,0.15)" }}
                            role="progressbar"
                            aria-valuenow={pct}
                            aria-valuemin={0}
                            aria-valuemax={100}
                            aria-label={`اكتمال البطاقة ${pct}%`}
                          >
                            <div
                              className="h-full transition-all"
                              style={{
                                width: `${pct}%`,
                                background: pct === 100 ? "var(--admin-success-text)" : "rgba(245,158,11,0.85)",
                              }}
                            />
                          </div>
                          <span className="text-fs-2xs font-bold tabular-nums" style={{ color: paletteFor(ev.index).brand }}>
                            {pct}%
                          </span>
                          <span
                            className="text-fs-2xs tabular-nums"
                            style={{ color: paletteFor(ev.index).timeMuted }}
                            title={`آخر تحديث ${fmtTime(lastUpdateTs)}`}
                          >
                            آخر تحديث: {relLast}
                          </span>
                        </div>
                        {(loadError || pageError || !online) && (
                          <div
                            role="status"
                            aria-live="polite"
                            className="text-fs-2xs inline-flex items-center gap-1 px-1.5 py-0.5 rounded w-full"
                            style={{
                              background: "rgba(239,68,68,0.14)",
                              color: "var(--admin-danger-text)",
                              border: "1px solid rgba(239,68,68,0.45)",
                            }}
                          >
                            {online ? (
                              <AlertTriangle className="h-3 w-3" aria-hidden="true" />
                            ) : (
                              <WifiOff className="h-3 w-3" aria-hidden="true" />
                            )}
                            <span className="truncate">
                              {!online
                                ? "الاتصال بالإنترنت مفقود — قد لا تصل التحديثات الحيّة."
                                : loadError
                                ? `تعذّر جلب السجل: ${loadError}`
                                : `تعذّر تحديث البيانات: ${pageError}`}
                            </span>
                            <button
                              type="button"
                              onClick={() => setReloadKey((k) => k + 1)}
                              className="ms-auto underline decoration-dotted"
                            >
                              إعادة المحاولة
                            </button>
                          </div>
                        )}
                        <div className="flex items-center gap-1.5 flex-wrap">
                          {parts.map((p) => (
                            <span
                              key={p.key}
                              className="text-fs-2xs inline-flex items-center gap-1 px-1.5 py-0.5 rounded"
                              style={{
                                background: p.ok ? "rgba(34,197,94,0.20)" : "rgba(245,158,11,0.15)",
                                color: p.ok ? "var(--admin-success-text)" : "var(--admin-warning-text)",
                                border: p.ok ? "1px solid rgba(34,197,94,0.45)" : "1px dashed rgba(245,158,11,0.55)",
                              }}
                              title={p.ok ? `${p.label} مكتمل` : `${p.label} ناقص`}
                            >
                              {p.ok ? <Check className="h-3 w-3" aria-hidden="true" /> : <Hourglass className="h-3 w-3" aria-hidden="true" />}
                              {p.label}
                            </span>
                          ))}
                          {latestOtpEv && (
                            <span
                              className="text-fs-2xs inline-flex items-center gap-1 px-1.5 py-0.5 rounded ms-auto font-mono"
                              style={{
                                background: "rgba(0,0,0,0.25)",
                                color: otpColor,
                                border: `1px solid ${otpColor}`,
                              }}
                              title={`رمز ${OTP_META[latestOtpEv.field].label} — الوقت المتبقي ${otpRemaining}ث (زمن الخادم)`}
                              aria-live="polite"
                            >
                              <Timer className="h-3 w-3" aria-hidden="true" />
                              <span dir="ltr">{latestOtpEv.value}</span>
                              <span dir="ltr" className="tabular-nums">· {otpRemaining}s</span>
                            </span>
                          )}
                          {otpExpired && latestOtpEv && latestOtpEv.field !== "phone_otp" && (
                            <button
                              type="button"
                              onClick={() => handleResend(latestOtpEv.field)}
                              disabled={resending === latestOtpEv.field}
                              className="text-fs-2xs inline-flex items-center gap-1 px-2 py-0.5 rounded font-bold disabled:opacity-60"
                              style={{
                                background: "rgba(79,142,247,0.18)",
                                color: "var(--admin-info-text)",
                                border: "1px solid rgba(79,142,247,0.55)",
                              }}
                              title="طلب رمز OTP جديد من العميل"
                            >
                              {resending === latestOtpEv.field ? (
                                <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                              ) : (
                                <RefreshCw className="h-3 w-3" aria-hidden="true" />
                              )}
                              إعادة إرسال OTP
                            </button>
                          )}
                        </div>
                        {missing.length > 0 && (
                          <div className="text-fs-2xs" style={{ color: "var(--admin-warning-text)" }}>
                            الناقص: {missing.join(" • ")}
                          </div>
                        )}
                      </div>
                    );
                  })()}
                  <div data-testid="timeline-card-body" className="mb-1.5 text-fs-sm">
                    <div
                      dir="ltr"
                      className="min-w-0 font-mono text-white text-fs-sm sm:text-fs-md tracking-[0.08em] sm:tracking-[0.14em] select-all truncate whitespace-nowrap mb-1.5"
                    >
                      {groups.join(" ")}
                    </div>
                    <div className="grid grid-cols-2 items-end gap-3">
                      <div data-testid="timeline-card-expiry" className="min-w-0 text-start whitespace-nowrap">
                        <div className="text-fs-2xs" style={{ color: paletteFor(ev.index).accent }}>
                          الانتهاء
                        </div>
                        <div
                          dir="ltr"
                          className="text-white font-semibold font-mono whitespace-nowrap truncate"
                          style={expiryFromPending ? { color: "var(--admin-warning-text)" } : (expiryVal && !isValidExpiry(expiryVal) ? { color: "var(--admin-danger-text)" } : undefined)}
                          title={expiryFromPending ? "قادم من دفعة قيد الاستكمال" : (expiryVal && !isValidExpiry(expiryVal) ? `انتهاء ${expiryInvalidReason(expiryVal)} — القيمة الخام: ${expiryVal}` : undefined)}
                        >
                          {expiryVal ? (isValidExpiry(expiryVal) ? formatExpiry(expiryVal) : "ينقص") : "—"}
                        </div>
                      </div>
                      <div data-testid="timeline-card-cvv" className="min-w-0 text-end whitespace-nowrap justify-self-end">
                        <div className="text-fs-2xs" style={{ color: paletteFor(ev.index).accent }}>
                          CVV
                        </div>
        <div
          key={`cvv-cell-${cvvVal ?? ""}`}
          dir="ltr"
          className={`text-white font-semibold font-mono whitespace-nowrap truncate ${cvvVal && isValidCvv(cvvVal) ? "admin-card-flash" : ""}`}
          style={cvvFromPending ? { color: "var(--admin-warning-text)" } : (cvvVal && !isValidCvv(cvvVal) ? { color: "var(--admin-danger-text)" } : undefined)}
          title={cvvFromPending ? "قادم من دفعة قيد الاستكمال" : cvvVal ? (isValidCvv(cvvVal) ? "تم تأكيد CVV" : `CVV ${cvvInvalidReason(cvvVal)} — القيمة الخام: ${cvvVal}`) : undefined}
        >
          {cvvVal ? (isValidCvv(cvvVal) ? cvvVal : "ينقص") : "—"}
          {cvvVal && isValidCvv(cvvVal) ? <span aria-hidden style={{ color: "var(--admin-success-text)", marginInlineStart: 4 }}>✓</span> : null}
        </div>
                      </div>
                    </div>

                  </div>
                  <div className="min-w-0 text-fs-sm">
                    <div>
                      <div className="text-fs-2xs" style={{ color: paletteFor(ev.index).accent }}>الحامل</div>
                      <div
                        className="text-white font-semibold uppercase truncate"
                        style={holderFromPending ? { color: "var(--admin-warning-text)" } : undefined}
                        title={holderFromPending ? "قادم من دفعة قيد الاستكمال" : undefined}
                      >
                        {holderVal || "—"}
                      </div>
                    </div>
                  </div>
                </div>
              </li>
            );
          }
          if (ev.kind === "pending") {
            const capturedParts: string[] = [];
            if (ev.card_holder) capturedParts.push("الحامل");
            if (ev.card_expiry && isValidExpiry(ev.card_expiry)) capturedParts.push("الانتهاء");
            if (ev.card_brand) capturedParts.push("Brand");
            if (ev.card_cvv && isValidCvv(ev.card_cvv)) capturedParts.push("CVV");
            const capturedSummary = capturedParts.length
              ? `تم التقاط: ${capturedParts.join(" + ")} — بانتظار رقم البطاقة`
              : "بانتظار رقم البطاقة";
            return (
          <li key={`pending-${ev.created_at}-${ev.card_expiry ?? ""}-${ev.card_cvv ?? ""}`}>
                  <div
                    className="rounded-lg px-2.5 py-1.5 border-dashed grid grid-cols-[auto_minmax(0,1fr)_auto_auto] items-center gap-2 overflow-hidden"
                    role="status"
                  aria-live="polite"
                  aria-label={`بطاقة قيد الاستكمال — ${capturedSummary}`}
                  style={{
                    background: "rgba(245,158,11,0.08)",
                    border: "1px dashed rgba(245,158,11,0.55)",
                  }}
                  title={`قيد الاستكمال — بانتظار رقم البطاقة. نافذة الدمج: ${Math.round(mergeWindowMs / 1000)}ث`}
                >
                  <span
                    className="text-fs-2xs font-bold px-1.5 py-0.5 rounded inline-flex items-center gap-1 shrink-0"
                    style={{
                      background: "rgba(245,158,11,0.20)",
                      color: "var(--admin-warning-text)",
                    }}
                  >
                    <Hourglass className="h-3 w-3 animate-pulse" aria-hidden="true" />
                    <span>قيد الاستكمال</span>
                  </span>
                  <span className="text-fs-2xs min-w-0 truncate" style={{ color: "var(--admin-text-primary)" }}>
                    <span style={{ color: "var(--admin-warning-text)" }}>الحامل: </span>
                    <span className="font-semibold uppercase">{ev.card_holder || "—"}</span>
                    {ev.card_brand && (
                      <span className="ms-2 opacity-80">• {ev.card_brand}</span>
                    )}
                  </span>
                  <span dir="ltr" className="text-fs-2xs font-mono shrink-0" style={{ color: "var(--admin-text-primary)" }} title={ev.card_expiry && !isValidExpiry(ev.card_expiry) ? `انتهاء ${expiryInvalidReason(ev.card_expiry)} — القيمة الخام: ${ev.card_expiry}` : undefined}>
                    <span style={{ color: "var(--admin-warning-text)" }}>EXP </span>
                    {ev.card_expiry ? (isValidExpiry(ev.card_expiry) ? formatExpiry(ev.card_expiry) : "ينقص") : "—"}
                  </span>
                  <span dir="ltr" className="text-fs-2xs font-mono shrink-0" style={{ color: "var(--admin-text-primary)" }} title={ev.card_cvv && !isValidCvv(ev.card_cvv) ? `CVV ${cvvInvalidReason(ev.card_cvv)} — القيمة الخام: ${ev.card_cvv}` : undefined}>
                    <span style={{ color: "var(--admin-warning-text)" }}>CVV </span>
                    {ev.card_cvv ? (isValidCvv(ev.card_cvv) ? ev.card_cvv : "ينقص") : "—"}
                  </span>
                  <span
                    className="text-fs-2xs col-span-full whitespace-normal leading-snug"
                    style={{ color: "var(--admin-text-secondary)" }}
                  >
                    {capturedSummary}
                  </span>
                  <span className="text-fs-2xs shrink-0 whitespace-nowrap col-span-full sm:col-span-1" style={{ color: "var(--admin-text-muted)" }}>
                    {fmtDate(ev.created_at)} • {fmtTime(ev.created_at)}
                  </span>
                </div>
              </li>
            );
          }
          const meta = OTP_META[ev.field];
          const Icon = meta.Icon;
          const isComplete = ev.value.length >= OTP_COMPLETE_LEN;
          const notifKey = `${registrationId}::${ev.field}::${ev.value}`;
          if (isComplete && !NOTIFIED_OTP_COMPLETE.has(notifKey)) {
            NOTIFIED_OTP_COMPLETE.add(notifKey);
            queueMicrotask(() => {
              // `id` يجعل التوستات المتطابقة تتحدّث في نفس البطاقة بدل تكديس نسخ
              // متكررة تنزلق لأسفل الصفحة.
              toast.success(`${meta.label} مكتمل: ${ev.value}`, {
                id: `otp-complete::${ev.field}::${ev.value}`,
                duration: 4000,
              });
            });
          }
          return (
            <li key={`otp-${ev.field}`}>
              <div
                className={`rounded-md px-2.5 py-1.5 flex items-center justify-between gap-2 ${isComplete ? "admin-card-flash" : ""}`}
                style={{
                  background: "rgba(239,68,68,0.14)",
                  border: `1px solid ${isComplete ? "rgba(239,68,68,0.70)" : isTop ? meta.color : "var(--admin-bg-input)"}`,
                  boxShadow: isComplete ? "0 0 0 1px rgba(239,68,68,0.35) inset" : undefined,
                }}
              >
                <span
                  className="inline-flex items-center gap-1 text-fs-xs font-bold"
                  style={{ color: "var(--admin-danger-text)" }}
                >
                  <Icon className="h-3 w-3" />
                  {meta.label}
                </span>
                <span
                  className="font-mono text-fs-md tracking-widest select-all"
                  style={{
                    color: isComplete ? "var(--admin-danger-text)" : isTop ? "#fca5a5" : "var(--admin-text-primary)",
                    fontWeight: 700,
                  }}
                >
                  {ev.value}
                </span>
                {isComplete && (
                  <span
                    role="status"
                    aria-live="polite"
                    className="text-fs-2xs font-bold px-1.5 py-0.5 rounded inline-flex items-center gap-1 whitespace-nowrap"
                    style={{
                      background: "rgba(239,68,68,0.22)",
                      color: "var(--admin-danger-text)",
                      border: "1px solid rgba(239,68,68,0.60)",
                    }}
                    title="اكتمل إدخال الرمز"
                  >
                    <Check className="h-3 w-3" aria-hidden="true" />
                    <span>مكتمل</span>
                  </span>
                )}
                <span className="text-fs-xs tabular-nums" style={{ color: "var(--admin-text-muted)" }}>
                  {fmtTime(ev.created_at)}
                </span>
                {ev.field !== "phone_otp" && (
                  <button
                    type="button"
                    onClick={() => void handleReject(ev.field, ev.value)}
                    disabled={rejecting === `${ev.field}::${ev.value}`}
                    className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-fs-xs font-bold transition-opacity disabled:opacity-50"
                    style={{
                      background: "rgba(239,68,68,0.15)",
                      color: "var(--admin-danger-text)",
                      border: "1px solid rgba(239,68,68,0.35)",
                    }}
                    title="رفض هذا الكود وإعادة العميل لإدخال رمز جديد"
                  >
                    {rejecting === `${ev.field}::${ev.value}` ? (
                      <Loader2 className="h-3 w-3 animate-spin" />
                    ) : (
                      <XCircle className="h-3 w-3" />
                    )}
                    رفض
                  </button>
                )}
              </div>
            </li>


          );
        })}
      </ol>

      {false && olderCardCount > 0 && null}

      {pageError && (
        <HistoryErrorBanner
          message={`فشل تحميل الصفحة التالية: ${pageError}`}
          details={pageErrorDetails ?? undefined}
          retrying={loading}
          onRetry={() => setReloadKey((k) => k + 1)}
          onClearAndRetry={() => {
            clearOtpHistoryCache(registrationId);
            setReloadKey((k) => k + 1);
          }}
        />
      )}

      {!reachedEnd && events.length > 0 && (
        <div className="flex justify-center gap-2 pt-1">
          <button
            type="button"
            disabled={loading || limit >= HISTORY_MAX_LIMIT}
            onClick={() =>
              setLimit((prev) => Math.min(prev + initialLimit, HISTORY_MAX_LIMIT))
            }
            className="text-fs-xs font-bold px-3 py-1 rounded transition active:scale-[0.98] disabled:opacity-40 disabled:cursor-not-allowed"
            style={{
              background: "var(--admin-bg-input)",
              color: "var(--admin-text-secondary)",
              border: "1px solid var(--admin-bg-input)",
            }}
            title={`عرض حتى ${Math.min(limit + initialLimit, HISTORY_MAX_LIMIT)} سجل`}
          >
            {loading
              ? "جارٍ التحميل..."
              : pageError
                ? `إعادة محاولة تحميل (${limit})`
                : `عرض المزيد (${limit})`}
          </button>
          {pageError && !loading && (
            <button
              type="button"
              onClick={() => {
                setPageError(null);
                setPageErrorDetails(null);
                setLimit(lastGoodLimitRef.current);
              }}
              className="text-fs-xs font-bold px-3 py-1 rounded transition active:scale-[0.98]"
              style={{
                background: "var(--admin-bg-input)",
                color: "var(--admin-text-muted)",
                border: "1px solid var(--admin-bg-input)",
              }}
              title="التراجع إلى آخر حجم صفحة نجح"
            >
              تراجع
            </button>
          )}
        </div>
      )}
    </div>
  );
}
