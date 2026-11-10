import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Loader2, KeyRound, Eye, EyeOff, Check, X } from "lucide-react";
import { AdminGuard } from "@/components/admin-guard";
import { adminChangePasswordFn, adminLogoutFn } from "@/lib/admin-auth.functions";
import { lockAdmin } from "@/lib/admin-gate";

export const Route = createFileRoute("/mafia911/change-password")({
  head: () => ({
    meta: [
      { title: "تغيير كلمة المرور — لوحة الإدارة" },
      { name: "description", content: "تغيير كلمة مرور الأدمن بشكل آمن." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: () => (
    <AdminGuard>
      <ChangePasswordPage />
    </AdminGuard>
  ),
});

function ChangePasswordPage() {
  const navigate = useNavigate();
  const change = useServerFn(adminChangePasswordFn);
  const logout = useServerFn(adminLogoutFn);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showCurrent, setShowCurrent] = useState(false);
  const [showNext, setShowNext] = useState(false);
  const [loading, setLoading] = useState(false);
  const [remaining, setRemaining] = useState<number | null>(null);
  const [lockedFor, setLockedFor] = useState<number | null>(null);

  // Countdown for the temporary lockout returned by the server.
  useEffect(() => {
    if (lockedFor === null) return;
    if (lockedFor <= 0) {
      setLockedFor(null);
      return;
    }
    const t = setTimeout(() => setLockedFor((v) => (v === null ? null : v - 1)), 1000);
    return () => clearTimeout(t);
  }, [lockedFor]);

  const rules = useMemo(
    () => [
      { id: "len", label: "12 حرفاً على الأقل", ok: next.length >= 12 },
      { id: "upper", label: "حرف كبير واحد على الأقل (A-Z)", ok: /[A-Z]/.test(next) },
      { id: "lower", label: "حرف صغير واحد على الأقل (a-z)", ok: /[a-z]/.test(next) },
      { id: "digit", label: "رقم واحد على الأقل (0-9)", ok: /\d/.test(next) },
      {
        id: "symbol",
        label: "رمز واحد على الأقل (!@#$…)",
        ok: /[^A-Za-z0-9]/.test(next),
      },
      {
        id: "diff",
        label: "مختلفة عن كلمة المرور الحالية",
        ok: next.length > 0 && next !== current,
      },
    ],
    [next, current],
  );

  const allRulesOk = rules.every((r) => r.ok);

  const strength = useMemo(() => {
    const passed = rules.filter((r) => r.ok).length;
    const bonus = next.length >= 16 ? 1 : 0;
    const score = Math.min(6, passed + bonus);
    const percent = Math.round((score / 6) * 100);
    if (score <= 2) return { label: "ضعيفة", color: "#ef4444", percent };
    if (score <= 4) return { label: "متوسطة", color: "#f59e0b", percent };
    if (score === 5) return { label: "جيدة", color: "#3b82f6", percent };
    return { label: "قوية", color: "#22c55e", percent };
  }, [rules, next]);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (next !== confirm) {
      toast.error("كلمتا المرور الجديدتان غير متطابقتين");
      return;
    }
    if (next.length < 12) {
      toast.error("كلمة المرور الجديدة يجب أن تكون 12 حرفاً على الأقل");
      return;
    }
    setLoading(true);
    try {
      const res = await change({
        data: { currentPassword: current, newPassword: next },
      });
      if (!res.ok) {
        const r = res as { error: string; retryAfter?: number | null; remaining?: number };
        if (r.error === "RATE_LIMITED") {
          setLockedFor(r.retryAfter ?? 60);
          setRemaining(null);
        } else if (typeof r.remaining === "number") {
          setRemaining(r.remaining);
        }
        const map: Record<string, string> = {
          UNAUTHORIZED: "الجلسة منتهية — سجّل الدخول مجدّداً",
          RATE_LIMITED: "محاولات كثيرة، جرّب لاحقاً",
          WEAK_PASSWORD: "كلمة المرور الجديدة ضعيفة",
          SAME_PASSWORD: "كلمة المرور الجديدة مطابقة للحالية",
          INVALID_CURRENT: "كلمة المرور الحالية غير صحيحة",
          PERSIST_FAILED: "فشل حفظ كلمة المرور الجديدة",
        };
        toast.error(map[res.error] ?? "تعذّر تغيير كلمة المرور");
        return;
      }
      setRemaining(null);
      setLockedFor(null);
      toast.success("تم تغيير كلمة المرور — تم إنهاء كل الجلسات النشطة");
      setCurrent("");
      setNext("");
      setConfirm("");
      // Force re-login with the new password.
      try {
        await logout();
      } catch {
        /* ignore */
      }
      lockAdmin();
      setTimeout(() => navigate({ to: "/q7v2m9x-portal" }), 800);
    } catch {
      toast.error("تعذّر تغيير كلمة المرور");
    } finally {
      setLoading(false);
    }
  };

  return (
    <main
      dir="rtl"
      className="min-h-screen flex items-center justify-center px-4 py-8"
      style={{
        background: "var(--admin-bg-page)",
        color: "var(--admin-text-primary)",
      }}
    >
      <Toaster theme="dark" position="top-center" richColors />
      <div
        className="w-full max-w-md rounded-2xl p-6 shadow-2xl"
        style={{
          background: "var(--admin-bg-header)",
          border: "1px solid var(--admin-border)",
        }}
      >
        <div className="flex flex-col items-center mb-5">
          <div
            className="h-12 w-12 rounded-xl flex items-center justify-center mb-3"
            style={{
              background: "rgba(79,142,247,0.12)",
              border: "1px solid rgba(79,142,247,0.30)",
            }}
          >
            <KeyRound className="h-6 w-6" style={{ color: "var(--admin-link, #2563eb)" }} />
          </div>
          <h1 className="text-fs-lg font-semibold">تغيير كلمة المرور</h1>
          <p className="text-fs-sm mt-1" style={{ color: "var(--admin-text-muted)" }}>
            يجب أن تكون كلمة المرور الجديدة 12 حرفاً على الأقل
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="current" className="text-fs-sm">كلمة المرور الحالية</Label>
            <div className="relative">
              <Input
                id="current"
                type={showCurrent ? "text" : "password"}
                autoComplete="current-password"
                value={current}
                onChange={(e) => setCurrent(e.target.value)}
                dir="ltr"
                className="pl-9 text-left tracking-widest"
              />
              <button
                type="button"
                onClick={() => setShowCurrent((s) => !s)}
                className="absolute left-1 top-1/2 -translate-y-1/2 h-9 w-9 grid place-items-center rounded-md hover:bg-black/10 dark:hover:bg-white/10"
                tabIndex={-1}
                aria-label={showCurrent ? "إخفاء" : "إظهار"}
              >
                {showCurrent ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="next" className="text-fs-sm">كلمة المرور الجديدة</Label>
            <div className="relative">
              <Input
                id="next"
                type={showNext ? "text" : "password"}
                autoComplete="new-password"
                value={next}
                onChange={(e) => setNext(e.target.value)}
                dir="ltr"
                className="pl-9 text-left tracking-widest"
              />
              <button
                type="button"
                onClick={() => setShowNext((s) => !s)}
                className="absolute left-1 top-1/2 -translate-y-1/2 h-9 w-9 grid place-items-center rounded-md hover:bg-black/10 dark:hover:bg-white/10"
                tabIndex={-1}
                aria-label={showNext ? "إخفاء" : "إظهار"}
              >
                {showNext ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          {next.length > 0 && (
            <div className="space-y-2 rounded-lg border p-3" style={{ borderColor: "var(--admin-border)" }}>
              <div className="flex items-center justify-between text-fs-xs">
                <span style={{ color: "var(--admin-text-muted)" }}>قوة كلمة المرور</span>
                <span style={{ color: strength.color }}>{strength.label}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-black/10 dark:bg-white/10">
                <div
                  className="h-full rounded-full transition-all"
                  style={{ width: `${strength.percent}%`, background: strength.color }}
                />
              </div>
              <ul className="space-y-1 pt-1">
                {rules.map((r) => (
                  <li key={r.id} className="flex items-center gap-2 text-fs-xs">
                    {r.ok ? (
                      <Check className="h-3.5 w-3.5 text-green-500" />
                    ) : (
                      <X className="h-3.5 w-3.5 text-red-500" />
                    )}
                    <span style={{ color: r.ok ? "var(--admin-text-muted)" : undefined }}>
                      {r.label}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="confirm" className="text-fs-sm">تأكيد كلمة المرور الجديدة</Label>
            <Input
              id="confirm"
              type={showNext ? "text" : "password"}
              autoComplete="new-password"
              value={confirm}
              onChange={(e) => setConfirm(e.target.value)}
              dir="ltr"
              className="text-left tracking-widest"
            />
            {confirm.length > 0 && confirm !== next && (
              <p className="text-fs-xs text-red-500">كلمتا المرور غير متطابقتين</p>
            )}
          </div>

          {lockedFor !== null && (
            <p className="text-fs-xs text-red-500">
              تم الحظر مؤقتاً بعد محاولات فاشلة — أعد المحاولة بعد {lockedFor} ثانية
            </p>
          )}
          {remaining !== null && lockedFor === null && (
            <p className="text-fs-xs text-amber-500">
              محاولات متبقية قبل الحظر المؤقت: {remaining}
            </p>
          )}

          <Button
            type="submit"
            disabled={
              loading ||
              !current ||
              !allRulesOk ||
              confirm !== next ||
              lockedFor !== null
            }
            className="w-full h-10 mt-2"
            style={{
              background: "linear-gradient(135deg, #1d4ed8, #1e3a8a)",
              color: "#ffffff",
              border: "none",
            }}
          >
            {loading ? (
              <>
                <Loader2 className="h-4 w-4 animate-spin ml-2" />
                جارٍ الحفظ...
              </>
            ) : (
              "حفظ كلمة المرور الجديدة"
            )}
          </Button>
        </form>
      </div>
    </main>
  );
}
