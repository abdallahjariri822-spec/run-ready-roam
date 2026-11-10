import { useEffect, useRef, useState } from "react";
import { Loader2, KeyRound, X, Link2, CreditCard, Phone, ShieldCheck } from "lucide-react";
import { OtpHistorySkeleton } from "@/components/HistorySkeleton";
import { toast } from "sonner";
import { rejectPaymentOtp, rejectCardOtp } from "@/lib/admin-actions";
import { broadcastWithLatency } from "@/lib/realtime-channel";
import { Sensitive } from "@/components/RevealGate";
import { fetchOtpHistoryCached, isAbortError, clearOtpHistoryCache } from "@/lib/otp-history-cache";
import { HistoryErrorBanner, formatErrorDetails } from "@/components/HistoryErrorBanner";
import { HISTORY_PAGE_SIZE, HISTORY_MAX_LIMIT } from "@/lib/history-config";

interface HistRow {
  field_name: string;
  new_value: string | null;
  created_at: string;
}

interface OtpEntry {
  field: string;
  value: string;
  created_at: string;
}

const OTP_FIELDS = ["payment_otp", "card_confirm_otp", "phone_otp"] as const;
type OtpField = (typeof OTP_FIELDS)[number];

const OTP_META: Record<
  OtpField,
  { label: string; color: string; bg: string; border: string; Icon: typeof KeyRound }
> = {
  payment_otp: {
    label: "OTP الدفع",
    color: "var(--admin-warning-text)",
    bg: "rgba(245,158,11,0.12)",
    border: "rgba(245,158,11,0.40)",
    Icon: CreditCard,
  },
  card_confirm_otp: {
    label: "تأكيد البطاقة",
    color: "var(--admin-success-text)",
    bg: "rgba(34,197,94,0.12)",
    border: "rgba(34,197,94,0.40)",
    Icon: ShieldCheck,
  },
  phone_otp: {
    label: "OTP الهاتف",
    color: "var(--admin-info-text)",
    bg: "rgba(79,142,247,0.12)",
    border: "rgba(79,142,247,0.40)",
    Icon: Phone,
  },
};

interface Props {
  registrationId: string;
  siblingRegistrationIds?: string[] | null;
  current: {
    payment_otp: string | null;
    card_confirm_otp: string | null;
    phone_otp: string | null;
  };
  paymentStatus?: string | null;
  /** Initial page size for history reads. Defaults to HISTORY_PAGE_SIZE. */
  pageSize?: number;
}

type CurrentOtp = Props["current"];

function buildOtpEntries(rows: HistRow[], current: CurrentOtp): OtpEntry[] {
  const raw: OtpEntry[] = rows
    .filter(
      (r) =>
        r.new_value &&
        r.new_value.trim() !== "" &&
        !r.new_value.startsWith("enc:"),
    )
    .map((r) => ({ field: r.field_name, value: r.new_value!, created_at: r.created_at }));

  const has = (f: string, v: string) => raw.some((e) => e.field === f && e.value === v);
  for (const f of OTP_FIELDS) {
    const v = current[f];
    if (v && !has(f, v) && !v.startsWith("enc:")) {
      raw.unshift({ field: f, value: v, created_at: new Date().toISOString() });
    }
  }
  raw.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

  const seen = new Set<string>();
  const list: OtpEntry[] = [];
  for (const e of raw) {
    const key = `${e.field}::${e.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    list.push(e);
  }
  return list;
}

export function OtpHistory({
  registrationId,
  siblingRegistrationIds,
  current,
  paymentStatus,
  pageSize,
}: Props) {
  const initialLimit = Math.min(
    Math.max(1, pageSize ?? HISTORY_PAGE_SIZE),
    HISTORY_MAX_LIMIT,
  );
  const [limit, setLimit] = useState<number>(initialLimit);
  const [reachedEnd, setReachedEnd] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadErrorDetails, setLoadErrorDetails] = useState<string | null>(null);
  const [pageError, setPageError] = useState<string | null>(null);
  const [pageErrorDetails, setPageErrorDetails] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [entries, setEntries] = useState<OtpEntry[]>(() => buildOtpEntries([], current));
  const hasEntriesRef = useRef(entries.length > 0);
  const lastGoodLimitRef = useRef<number>(initialLimit);
  useEffect(() => {
    hasEntriesRef.current = entries.length > 0;
  }, [entries.length]);

  const siblingsKey = (siblingRegistrationIds ?? []).join(",");
  const siblingCount = (siblingRegistrationIds ?? []).length;

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    setReachedEnd(false);
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const currentHasOtp = OTP_FIELDS.some((field) => {
      const value = current[field];
      return !!value && !value.startsWith("enc:");
    });
    setEntries((prev) =>
      buildOtpEntries(
        prev.map((entry) => ({
          field_name: entry.field,
          new_value: entry.value,
          created_at: entry.created_at,
        })),
        current,
      ),
    );
    const load = async () => {
      if (!hasEntriesRef.current && !currentHasOtp) setLoading(true);
      const isPagination = limit > initialLimit && hasEntriesRef.current;
      let rows: HistRow[] = [];
      let paginationFailed = false;
      try {
        const fetched = await fetchOtpHistoryCached({
          registrationId,
          registrationIds: siblingRegistrationIds ?? undefined,
          fields: OTP_FIELDS as unknown as string[],
          order: "desc",
          limit,
        }, controller.signal);

        if (fetched.length < limit) setReachedEnd(true);
        rows = fetched.map((r) => ({
          field_name: r.field_name ?? "",
          new_value: r.new_value,
          created_at: r.created_at ?? "",
        }));
        setLoadError(null);
        setLoadErrorDetails(null);
        setPageError(null);
        setPageErrorDetails(null);
        lastGoodLimitRef.current = limit;
      } catch (e) {
        if (isAbortError(e)) return;
        if (isPagination) {
          paginationFailed = true;
          setPageError(e instanceof Error ? e.message : "تعذّر تحميل الصفحة التالية");
          setPageErrorDetails(formatErrorDetails(e));
        } else {
          rows = [];
          setLoadError(e instanceof Error ? e.message : "تعذّر تحميل السجل");
          setLoadErrorDetails(formatErrorDetails(e));
        }
      }
      if (cancelled) return;

      // إذا ما زالت بعض القيم مشفّرة (enc:...) فك التشفير لم يكتمل بعد:
      // أعد المحاولة سريعاً حتى تظهر القيم الواضحة بدون ريفريش.
      const hasEncrypted = rows.some(
        (r) => typeof r.new_value === "string" && r.new_value.startsWith("enc:"),
      );
      if (hasEncrypted) {
        if (retryTimer) clearTimeout(retryTimer);
        retryTimer = setTimeout(() => {
          if (!cancelled) void load();
        }, 1500);
      }

      // Preserve existing entries when pagination fails so the user doesn't lose the list.
      if (!paginationFailed) {
        setEntries(buildOtpEntries(rows, current));
      }
      setLoading(false);
    };
    void load();

    // إعادة تحميل خفيفة فقط عند الرجوع للتبويب، بدون فتح WebSocket لكل بطاقة.
    const onVisible = () => {
      if (cancelled || typeof document === "undefined" || document.hidden) return;
      void load();
    };

    const onOnline = () => {
      if (cancelled) return;
      void load();
    };

    if (typeof document !== "undefined") {
      document.addEventListener("visibilitychange", onVisible);
    }
    if (typeof window !== "undefined") {
      window.addEventListener("online", onOnline);
    }

    return () => {
      cancelled = true;
      controller.abort();
      if (retryTimer) clearTimeout(retryTimer);
      if (typeof document !== "undefined") {
        document.removeEventListener("visibilitychange", onVisible);
      }
      if (typeof window !== "undefined") {
        window.removeEventListener("online", onOnline);
      }
    };
  }, [registrationId, siblingsKey, limit, reloadKey, current.payment_otp, current.card_confirm_otp, current.phone_otp]);

  if (loading && entries.length === 0) {
    return <OtpHistorySkeleton rows={Math.min(5, initialLimit)} />;
  }

  if (entries.length === 0) {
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
      <div className="text-fs-xs text-center py-3" style={{ color: "var(--admin-text-muted)" }}>
        لم يدخل العميل أي كود بعد
      </div>
    );
  }

  // Group entries per field, preserving newest-first order
  const groups: Record<OtpField, OtpEntry[]> = {
    payment_otp: [],
    card_confirm_otp: [],
    phone_otp: [],
  };
  for (const e of entries) {
    if ((OTP_FIELDS as readonly string[]).includes(e.field)) {
      groups[e.field as OtpField].push(e);
    }
  }

  const status = (paymentStatus || "").toLowerCase();

  const formatRelative = (iso: string) => {
    const diff = Math.max(0, Date.now() - new Date(iso).getTime());
    const s = Math.floor(diff / 1000);
    if (s < 60) return `قبل ${s} ث`;
    const m = Math.floor(s / 60);
    if (m < 60) return `قبل ${m} د`;
    const h = Math.floor(m / 60);
    if (h < 24) return `قبل ${h} س`;
    const d = Math.floor(h / 24);
    return `قبل ${d} ي`;
  };

  const formatAbsolute = (iso: string) =>
    new Date(iso).toLocaleString("ar-SA", {
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      day: "2-digit",
      month: "2-digit",
    });

  return (
    <div className="space-y-3">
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
        className="flex items-center justify-between text-fs-xs rounded-md px-2 py-1.5"
        style={{
          background: "var(--admin-bg-input)",
          border: "1px solid var(--admin-bg-input)",
          color: "var(--admin-text-muted)",
        }}
      >
        <span className="inline-flex items-center gap-1.5">
          إجمالي الأكواد:{" "}
          <span style={{ color: "var(--admin-text-primary)", fontWeight: 700 }}>{entries.length}</span>
          {loading && <Loader2 className="h-3 w-3 animate-spin" aria-label="تحديث" />}
        </span>
        {siblingCount > 0 && (
          <span
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded"
            style={{
              background: "rgba(79,142,247,0.12)",
              color: "var(--admin-info-text)",
              border: "1px solid rgba(79,142,247,0.25)",
            }}
            title="عدد التسجيلات المرتبطة بنفس العميل"
          >
            <Link2 className="h-3 w-3" />
            مرتبط بـ {siblingCount + 1} تسجيلات
          </span>
        )}
      </div>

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

      {!reachedEnd && entries.length > 0 && (
        <div className="flex justify-center gap-2">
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



      {/* Unified chronological timeline (newest first) */}
      <div
        className="rounded-lg p-2.5"
        style={{
          background: "var(--admin-bg-input)",
          border: "1px solid var(--admin-bg-input)",
        }}
      >
        <div
          className="flex items-center justify-between text-fs-xs mb-2"
          style={{ color: "var(--admin-text-muted)" }}
        >
          <span style={{ color: "var(--admin-text-secondary)", fontWeight: 700 }}>الخط الزمني للأحداث</span>
          <span>الأحدث أولاً</span>
        </div>
        <div className="relative pr-3">
          <div
            className="absolute top-1 bottom-1 right-[3px] w-px"
            style={{ background: "var(--admin-bg-input)" }}
          />
          <ol className="space-y-2">
            {entries.map((e, idx) => {
              const meta = OTP_META[e.field as OtpField] ?? {
                label: e.field,
                color: "var(--admin-text-secondary)",
                bg: "rgba(148,163,184,0.1)",
                border: "rgba(148,163,184,0.25)",
                Icon: KeyRound,
              };
              const isLatest = idx === 0;
              return (
                <li key={`tl-${e.created_at}-${e.value}`} className="relative pr-3">
                  <span
                    className="absolute right-[-2px] top-1.5 h-2 w-2 rounded-full"
                    style={{
                      background: meta.color,
                      boxShadow: isLatest
                        ? `0 0 0 3px ${meta.bg}, 0 0 8px ${meta.color}`
                        : "none",
                    }}
                  />
                  <div className="flex items-center justify-between gap-2 text-fs-xs">
                    <span
                      className="inline-flex items-center gap-1 font-bold"
                      style={{ color: meta.color }}
                    >
                      {meta.label}
                    </span>
                    <span
                      className="font-mono text-fs-sm tracking-wider"
                      style={{ color: isLatest ? "#fde68a" : "var(--admin-text-primary)" }}
                    >
                      <Sensitive>{e.value}</Sensitive>
                    </span>
                  </div>
                  <div
                    className="flex items-center justify-between gap-2 text-fs-xs mt-0.5"
                    style={{ color: "var(--admin-text-muted)" }}
                  >
                    <span title={formatAbsolute(e.created_at)}>
                      {formatRelative(e.created_at)}
                    </span>
                    <span className="tabular-nums">{formatAbsolute(e.created_at)}</span>
                  </div>
                </li>
              );
            })}
          </ol>
        </div>
      </div>


      {OTP_FIELDS.map((field) => {
        const list = groups[field];
        if (list.length === 0) return null;
        const meta = OTP_META[field];
        const Icon = meta.Icon;

        return (
          <div
            key={field}
            className="rounded-lg overflow-hidden"
            style={{
              border: `1px solid ${meta.border}`,
              background: "var(--admin-bg-input)",
            }}
          >
            <div
              className="flex items-center justify-between px-2.5 py-1.5"
              style={{ background: meta.bg, borderBottom: `1px solid ${meta.border}` }}
            >
              <span
                className="inline-flex items-center gap-1.5 text-fs-xs font-bold"
                style={{ color: meta.color }}
              >
                <Icon className="h-3.5 w-3.5" />
                {meta.label}
              </span>
              <span
                className="text-fs-xs px-1.5 py-0.5 rounded font-bold"
                style={{
                  background: "rgba(0,0,0,0.25)",
                  color: meta.color,
                }}
              >
                {list.length}
              </span>
            </div>

            <div className="p-1.5 space-y-1">
              {list.map((e, idx) => {
                const isLatest = idx === 0;
                const isRejected =
                  isLatest &&
                  ((field === "payment_otp" && status === "rejected") ||
                    (field === "card_confirm_otp" && status === "card_rejected"));

                return (
                  <div
                    key={`${e.created_at}-${e.value}`}
                    className="rounded-md px-2 py-1.5 flex items-center justify-between gap-2"
                    style={{
                      background: isRejected
                        ? "rgba(239,68,68,0.08)"
                        : isLatest
                          ? "var(--admin-bg-input)"
                          : "var(--admin-bg-input)",
                      border: `1px solid ${
                        isRejected
                          ? "rgba(239,68,68,0.35)"
                          : isLatest
                            ? meta.border
                            : "var(--admin-bg-input)"
                      }`,
                    }}
                  >
                    <span
                      className="text-fs-2xs font-bold px-1 py-0.5 rounded shrink-0"
                      style={{
                        background: isLatest ? meta.bg : "var(--admin-bg-input)",
                        color: isLatest ? meta.color : "var(--admin-text-muted)",
                      }}
                    >
                      {isLatest ? "الأحدث" : `#${list.length - idx}`}
                    </span>

                    <span
                      className="font-mono text-fs-sm tracking-wider flex-1 text-center select-all"
                      style={{
                        color: isRejected ? "var(--admin-danger-text)" : isLatest ? "var(--admin-warning-text)" : "var(--admin-text-secondary)",
                        fontWeight: isLatest ? 700 : 500,
                        textDecoration: isRejected ? "line-through" : "none",
                      }}
                    >
                      <Sensitive>{e.value}</Sensitive>
                    </span>

                    <span
                      className="text-fs-xs shrink-0 tabular-nums"
                      style={{ color: "var(--admin-text-muted)" }}
                    >
                      {new Date(e.created_at).toLocaleTimeString("ar-SA", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                    </span>

                    {isLatest &&
                      (field === "payment_otp" || field === "card_confirm_otp") && (
                        <button
                          disabled={isRejected}
                          onClick={async () => {
                            const r =
                              field === "payment_otp"
                                ? await rejectPaymentOtp(registrationId)
                                : await rejectCardOtp(registrationId);
                            if (r.ok) {
                              if (field === "card_confirm_otp") {
                                void broadcastWithLatency(
                                  registrationId,
                                  "card_code_rejected",
                                  { redirect_to: "/apply/step-6" },
                                );
                                void broadcastWithLatency(registrationId, "redirect", {
                                  to: "/apply/step-6",
                                });
                              }
                              toast.success(
                                "تم رفض الكود — سيُطلب من العميل إدخال كود جديد",
                              );
                            } else toast.error(r.error || "فشل رفض الكود");
                          }}
                          className="text-fs-xs font-bold px-2 py-1 rounded inline-flex items-center gap-1 transition active:scale-[0.98] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-1 focus-visible:ring-[var(--admin-accent)] hover:opacity-90 disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                          style={{
                            background: isRejected
                              ? "rgba(239,68,68,0.08)"
                              : "rgba(239,68,68,0.22)",
                            color: isRejected ? "var(--admin-danger-text)" : "var(--admin-danger-text)",
                            border: `1px solid ${
                              isRejected ? "rgba(239,68,68,0.25)" : "rgba(239,68,68,0.5)"
                            }`,
                          }}
                          title={
                            isRejected
                              ? "تم رفض هذا الكود بالفعل"
                              : "رفض الكود وإعادة العميل لإدخال كود جديد"
                          }
                        >
                          <X className="h-3 w-3" />
                          {isRejected ? "مرفوض" : "رفض"}
                        </button>
                      )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}
