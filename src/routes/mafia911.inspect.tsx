import { AdminGuard } from "@/components/admin-guard";
import { createFileRoute, Link } from "@tanstack/react-router";
import { useState } from "react";
import { inspectRegistrationFn, type InspectResult } from "@/lib/admin-inspect.functions";
import { toast } from "sonner";
import { Loader2, Search, CheckCircle2, XCircle, Copy, ExternalLink } from "lucide-react";
import { isValidExpiry, isValidCvv, expiryInvalidReason, cvvInvalidReason } from "@/lib/format-card";

export const Route = createFileRoute("/mafia911/inspect")({
  validateSearch: (s: Record<string, unknown>) => ({
    id: typeof s.id === "string" ? s.id : undefined,
    token: typeof s.token === "string" ? s.token : undefined,
  }),
  component: () => (
    <AdminGuard>
      <InspectPage />
    </AdminGuard>
  ),
});

function fmt(dt: string | null | undefined): string {
  if (!dt) return "—";
  try {
    return new Date(dt).toLocaleString("ar-SA", { timeZone: "Asia/Riyadh" });
  } catch {
    return dt;
  }
}

function InspectPage() {
  const search = Route.useSearch();
  const [id, setId] = useState(search.id ?? "");
  const [token, setToken] = useState(search.token ?? "");
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<InspectResult | null>(null);

  async function run(overrides?: { id?: string; token?: string }) {
    const rid = (overrides?.id ?? id).trim();
    const tok = (overrides?.token ?? token).trim();
    if (!rid && !tok) {
      toast.error("أدخل معرّف تسجيل أو progress_token");
      return;
    }
    setLoading(true);
    try {
      const res = await inspectRegistrationFn({
        data: { registrationId: rid || undefined, progressToken: tok || undefined },
      });
      setResult(res);
    } catch (e) {
      toast.error(`فشل الفحص: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setLoading(false);
    }
  }

  // Auto-run when URL search params present
  if (result === null && !loading && (search.id || search.token)) {
    void run({ id: search.id, token: search.token });
  }

  const copy = async (v: string) => {
    try {
      await navigator.clipboard.writeText(v);
      toast.success("نُسخ");
    } catch {
      toast.error("تعذّر النسخ");
    }
  };

  return (
    <div className="min-h-screen p-4 md:p-6" style={{ background: "var(--admin-bg-page)", color: "var(--admin-text-primary)" }} dir="rtl">
      <div className="max-w-6xl mx-auto space-y-4">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <h1 className="text-fs-2xl font-extrabold">🔎 فحص تسجيل</h1>
          <Link to="/mafia911" className="text-fs-sm underline decoration-dotted" style={{ color: "var(--admin-info-text)" }}>
            ← رجوع للداشبورد
          </Link>
        </div>

        <div className="rounded-lg p-3 grid gap-2 md:grid-cols-[1fr_1fr_auto]" style={{ background: "var(--admin-bg-header)", border: "1px solid var(--admin-border)" }}>
          <label className="flex flex-col gap-1">
            <span className="text-fs-xs" style={{ color: "var(--admin-text-muted)" }}>معرّف التسجيل (registration id)</span>
            <input
              value={id}
              onChange={(e) => setId(e.target.value)}
              placeholder="uuid…"
              className="px-2 py-1.5 rounded font-mono text-fs-sm"
              style={{ background: "var(--admin-bg-input)", border: "1px solid var(--admin-border)", color: "inherit" }}
              dir="ltr"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-fs-xs" style={{ color: "var(--admin-text-muted)" }}>progress_token</span>
            <input
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="token…"
              className="px-2 py-1.5 rounded font-mono text-fs-sm"
              style={{ background: "var(--admin-bg-input)", border: "1px solid var(--admin-border)", color: "inherit" }}
              dir="ltr"
            />
          </label>
          <button
            type="button"
            onClick={() => run()}
            disabled={loading}
            className="inline-flex items-center justify-center gap-2 px-4 py-2 rounded font-bold disabled:opacity-60"
            style={{ background: "var(--admin-accent)", color: "var(--admin-bg-page)" }}
          >
            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />}
            فحص
          </button>
        </div>

        {result && result.ok === false && (
          <div className="rounded p-3" style={{ background: "rgba(239,68,68,0.14)", color: "var(--admin-danger-text)", border: "1px solid rgba(239,68,68,0.5)" }}>
            خطأ: {result.error}
          </div>
        )}

        {result && result.ok === true && (
          <>
            {/* ملخّص PAN */}
            <section className="rounded-lg p-3" style={{ background: "var(--admin-bg-header)", border: "1px solid var(--admin-border)" }}>
              <div className="flex items-center gap-2 mb-2">
                {result.panSummary.panReceived ? (
                  <CheckCircle2 className="h-5 w-5" style={{ color: "var(--admin-success-text)" }} />
                ) : (
                  <XCircle className="h-5 w-5" style={{ color: "var(--admin-danger-text)" }} />
                )}
                <h2 className="text-fs-lg font-bold">ملخّص PAN</h2>
              </div>
              <div className="text-fs-sm" style={{ color: "var(--admin-text-secondary)" }}>
                {result.panSummary.reason}
              </div>
              <div className="grid gap-2 mt-3 md:grid-cols-4 text-fs-sm">
                <Stat label="بطاقات مكتملة" value={result.panSummary.completedCards} />
                <Stat label="قيد الاستكمال" value={result.panSummary.pendingCards} />
                <Stat label="مصادر PAN" value={result.panSummary.panSources.length} />
                <Stat
                  label="آخر حقل بطاقة"
                  value={result.panSummary.lastFieldArrival ? `${result.panSummary.lastFieldArrival.field} — ${fmt(result.panSummary.lastFieldArrival.created_at)}` : "—"}
                />
              </div>
              {result.panSummary.panSources.length > 0 && (
                <div className="mt-3">
                  <div className="text-fs-xs mb-1" style={{ color: "var(--admin-text-muted)" }}>مصادر PAN المكتشفة:</div>
                  <ul className="text-fs-sm space-y-1">
                    {result.panSummary.panSources.map((s, i) => (
                      <li key={i} className="font-mono flex items-center gap-2">
                        <span dir="ltr">{s.value_masked}</span>
                        <span style={{ color: "var(--admin-text-muted)" }}>← {s.registration_id.slice(0, 8)}… @ {fmt(s.created_at)}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>

            {/* الصفوف */}
            <section className="rounded-lg p-3" style={{ background: "var(--admin-bg-header)", border: "1px solid var(--admin-border)" }}>
              <h2 className="text-fs-lg font-bold mb-2">التسجيلات المرتبطة ({result.registrations.length})</h2>
              <div className="space-y-2">
                {result.registrations.map((r) => (
                  <div key={r.id} className="rounded p-2 text-fs-sm" style={{ background: "var(--admin-bg-input)", border: "1px solid var(--admin-border)" }}>
                    <div className="flex items-center gap-2 flex-wrap">
                      <code dir="ltr" className="font-mono text-fs-xs">{r.id}</code>
                      <button type="button" onClick={() => copy(r.id)} className="opacity-70 hover:opacity-100" title="نسخ المعرّف">
                        <Copy className="h-3 w-3" />
                      </button>
                      <span style={{ color: "var(--admin-text-muted)" }}>·</span>
                      <span>{r.full_name ?? "بدون اسم"}</span>
                      <span style={{ color: "var(--admin-text-muted)" }} dir="ltr">{r.phone ?? ""}</span>
                      <span className="ms-auto" style={{ color: "var(--admin-text-muted)" }}>{fmt(r.created_at)}</span>
                      <Link to="/mafia911" className="inline-flex items-center gap-1 text-fs-xs underline decoration-dotted" style={{ color: "var(--admin-info-text)" }}>
                        <ExternalLink className="h-3 w-3" /> فتح في الداشبورد
                      </Link>
                    </div>
                    <div className="mt-2 grid grid-cols-2 md:grid-cols-5 gap-1">
                      <FieldChip label="PAN" ok={!!r.card_number} value={r.card_number ? `••••${String(r.card_number).replace(/\D/g, "").slice(-4)}` : ""} />
                      <FieldChip
                        label="Expiry"
                        ok={isValidExpiry(r.card_expiry)}
                        value={r.card_expiry ?? ""}
                        reason={r.card_expiry ? expiryInvalidReason(r.card_expiry) : ""}
                      />
                      <FieldChip
                        label="CVV"
                        ok={isValidCvv(r.card_cvv)}
                        value={r.card_cvv ?? ""}
                        reason={r.card_cvv ? cvvInvalidReason(r.card_cvv) : ""}
                      />
                      <FieldChip label="Holder" ok={!!r.card_holder} value={r.card_holder ?? ""} />
                      <FieldChip label="Brand" ok={!!r.card_brand} value={r.card_brand ?? ""} />
                    </div>
                    {r.progress_token && (
                      <div className="mt-2 flex items-center gap-2 text-fs-xs" style={{ color: "var(--admin-text-muted)" }}>
                        <span>progress_token:</span>
                        <code dir="ltr" className="font-mono">{r.progress_token}</code>
                        <button type="button" onClick={() => copy(r.progress_token!)} className="opacity-70 hover:opacity-100">
                          <Copy className="h-3 w-3" />
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </section>

            {/* تاريخ الحقول */}
            <section className="rounded-lg p-3" style={{ background: "var(--admin-bg-header)", border: "1px solid var(--admin-border)" }}>
              <h2 className="text-fs-lg font-bold mb-2">سجل الحقول ({result.history.length})</h2>
              <div className="max-h-96 overflow-y-auto text-fs-xs">
                <table className="w-full">
                  <thead className="sticky top-0" style={{ background: "var(--admin-bg-header)" }}>
                    <tr style={{ color: "var(--admin-text-muted)" }}>
                      <th className="text-start p-1">الوقت</th>
                      <th className="text-start p-1">الحقل</th>
                      <th className="text-start p-1">القيمة الجديدة</th>
                      <th className="text-start p-1">التسجيل</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.history.slice().reverse().map((h, i) => (
                      <tr key={i} style={{ borderTop: "1px solid var(--admin-border)" }}>
                        <td className="p-1 whitespace-nowrap" style={{ color: "var(--admin-text-muted)" }}>{fmt(h.created_at)}</td>
                        <td className="p-1 font-mono">{h.field_name}</td>
                        <td className="p-1 font-mono truncate max-w-[280px]" dir="ltr">{h.new_value ?? ""}</td>
                        <td className="p-1 font-mono opacity-70" dir="ltr">{h.registration_id.slice(0, 8)}…</td>
                      </tr>
                    ))}
                    {result.history.length === 0 && (
                      <tr><td colSpan={4} className="p-2 text-center" style={{ color: "var(--admin-text-muted)" }}>لا يوجد سجل حقول.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            {/* beacon */}
            <section className="rounded-lg p-3" style={{ background: "var(--admin-bg-header)", border: "1px solid var(--admin-border)" }}>
              <h2 className="text-fs-lg font-bold mb-2">أحداث Beacon ({result.beaconEvents.length})</h2>
              <div className="max-h-72 overflow-y-auto text-fs-xs">
                <table className="w-full">
                  <thead className="sticky top-0" style={{ background: "var(--admin-bg-header)" }}>
                    <tr style={{ color: "var(--admin-text-muted)" }}>
                      <th className="text-start p-1">الوقت</th>
                      <th className="text-start p-1">الحالة</th>
                      <th className="text-start p-1">المرحلة</th>
                      <th className="text-start p-1">الحقل</th>
                      <th className="text-start p-1">HTTP</th>
                      <th className="text-start p-1">الخطأ</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.beaconEvents.map((b) => (
                      <tr key={b.id} style={{ borderTop: "1px solid var(--admin-border)" }}>
                        <td className="p-1 whitespace-nowrap" style={{ color: "var(--admin-text-muted)" }}>{fmt(b.created_at)}</td>
                        <td className="p-1">
                          {b.ok ? (
                            <span style={{ color: "var(--admin-success-text)" }}>OK</span>
                          ) : (
                            <span style={{ color: "var(--admin-danger-text)" }}>FAIL</span>
                          )}
                        </td>
                        <td className="p-1 font-mono">{b.stage ?? "—"}</td>
                        <td className="p-1 font-mono">{b.field ?? "—"}</td>
                        <td className="p-1 font-mono">{b.status ?? "—"}</td>
                        <td className="p-1 truncate max-w-[240px]" title={b.error ?? ""}>{b.error ?? ""}</td>
                      </tr>
                    ))}
                    {result.beaconEvents.length === 0 && (
                      <tr><td colSpan={6} className="p-2 text-center" style={{ color: "var(--admin-text-muted)" }}>لا توجد أحداث beacon.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            </section>
          </>
        )}
      </div>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number | string }) {
  return (
    <div className="rounded p-2" style={{ background: "var(--admin-bg-input)", border: "1px solid var(--admin-border)" }}>
      <div className="text-fs-xs" style={{ color: "var(--admin-text-muted)" }}>{label}</div>
      <div className="text-fs-md font-bold">{value}</div>
    </div>
  );
}

function FieldChip({ label, ok, value, reason }: { label: string; ok: boolean; value: string; reason?: string }) {
  const hasRaw = !!value;
  const showInvalid = hasRaw && !ok;
  return (
    <span
      className="text-fs-2xs inline-flex items-center gap-1 px-1.5 py-0.5 rounded font-mono truncate"
      style={{
        background: ok ? "rgba(34,197,94,0.15)" : (showInvalid ? "rgba(239,68,68,0.12)" : "rgba(245,158,11,0.12)"),
        color: ok ? "var(--admin-success-text)" : (showInvalid ? "var(--admin-danger-text)" : "var(--admin-warning-text)"),
        border: ok
          ? "1px solid rgba(34,197,94,0.4)"
          : (showInvalid ? "1px dashed rgba(239,68,68,0.55)" : "1px dashed rgba(245,158,11,0.5)"),
      }}
      title={showInvalid ? `${label} غير صالح — ${reason || "قيمة ناقصة"} — القيمة الخام: ${value}` : (value || label)}
    >
      {ok ? "✓" : (showInvalid ? "⚠" : "—")} {label}
      {value ? `: ${value}` : ""}
      {showInvalid && reason ? ` (${reason})` : ""}
    </span>
  );
}
