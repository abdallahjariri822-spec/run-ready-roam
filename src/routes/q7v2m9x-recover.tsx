import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { useServerFn } from "@tanstack/react-start";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import {
  Loader2,
  KeyRound,
  Eye,
  EyeOff,
  ArrowRight,
  Mail,
  Send,
} from "lucide-react";
import {
  adminRequestRecoveryCodeFn,
  adminResetPasswordFn,
} from "@/lib/admin-auth.functions";

export const Route = createFileRoute("/q7v2m9x-recover")({
  head: () => ({
    meta: [
      { title: "استعادة كلمة المرور — لوحة الإدارة" },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: RecoverPage,
});

function RecoverPage() {
  const navigate = useNavigate();
  const requestCode = useServerFn(adminRequestRecoveryCodeFn);
  const reset = useServerFn(adminResetPasswordFn);

  const [email, setEmail] = useState("");
  const [sending, setSending] = useState(false);
  const [sentAt, setSentAt] = useState<number | null>(null);
  const [cooldown, setCooldown] = useState(0); // seconds remaining

  const [recoveryToken, setRecoveryToken] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showToken, setShowToken] = useState(false);
  const [showPw, setShowPw] = useState(false);
  const [loading, setLoading] = useState(false);

  // Countdown for the resend cooldown (capped at 10 minutes).
  useEffect(() => {
    if (cooldown <= 0) return;
    const id = window.setInterval(() => {
      setCooldown((s) => (s <= 1 ? 0 : s - 1));
    }, 1000);
    return () => window.clearInterval(id);
  }, [cooldown]);

  const startCooldown = (seconds: number) => {
    const capped = Math.min(Math.max(seconds, 1), 600); // hard cap: 10 min
    setCooldown(capped);
  };

  const formatCooldown = (s: number) => {
    const m = Math.floor(s / 60);
    const r = s % 60;
    return m > 0
      ? `${m}:${r.toString().padStart(2, "0")}`
      : `${r}ث`;
  };

  const onSendCode = async () => {
    if (cooldown > 0) return;
    if (!email.includes("@")) {
      toast.error("أدخل بريد إلكتروني صحيح");
      return;
    }
    setSending(true);
    try {
      const res = await requestCode({ data: { email } });
      if (!res.ok) {
        if (res.error === "RATE_LIMITED" || res.error === "COOLDOWN") {
          const wait = res.retryAfter ?? 90;
          startCooldown(wait);
          toast.error(
            res.error === "COOLDOWN"
              ? `انتظر ${formatCooldown(Math.min(wait, 600))} قبل إعادة الإرسال`
              : `محاولات كثيرة، جرّب بعد ${formatCooldown(Math.min(wait, 600))}`,
          );
        } else {
          toast.error("تعذّر إرسال الرمز، حاول لاحقاً");
        }
        return;
      }
      setSentAt(Date.now());
      // Mirrors the server-enforced cooldown returned by the server fn.
      startCooldown(("cooldown" in res && res.cooldown) || 90);
      toast.success(
        "إذا كان البريد مصرّحاً به، تم إرسال رمز الاستعادة إليه",
      );
    } catch (err) {
      console.error("[mafia-recover] request code failed", err);
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`حصل خطأ غير متوقع: ${msg}`);
    } finally {
      setSending(false);
    }
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPassword.length < 8) {
      toast.error("كلمة المرور يجب أن تكون 8 أحرف على الأقل");
      return;
    }
    if (newPassword !== confirmPassword) {
      toast.error("كلمة المرور غير متطابقة");
      return;
    }
    setLoading(true);
    try {
      const res = await reset({
        data: { recoveryToken, newPassword },
      });
      if (!res.ok) {
        if (res.error === "RATE_LIMITED") {
          toast.error(
            res.retryAfter
              ? `محاولات كثيرة، جرّب بعد ${res.retryAfter} ثانية`
              : "محاولات كثيرة، جرّب لاحقاً",
          );
        } else if (res.error === "INVALID_TOKEN") {
          toast.error("الرمز غير صحيح أو انتهت صلاحيته");
        } else {
          toast.error("تعذّر حفظ كلمة المرور، حاول مرة أخرى");
        }
        return;
      }
      toast.success("تم تعيين كلمة مرور جديدة");
      setTimeout(() => navigate({ to: "/q7v2m9x-portal" }), 800);
    } catch (err) {
      console.error("[mafia-recover] reset failed", err);
      const msg = err instanceof Error ? err.message : String(err);
      toast.error(`حصل خطأ غير متوقع: ${msg}`);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main
      dir="rtl"
      className="min-h-screen flex items-center justify-center px-4"
      style={{
        background:
          "radial-gradient(1200px 600px at 90% -10%, rgba(79,142,247,0.12), transparent 60%), radial-gradient(900px 500px at 10% 110%, rgba(29,78,216,0.10), transparent 55%), var(--admin-bg-page)",
        color: "var(--admin-text-primary)",
      }}
    >
      <Toaster theme="dark" position="top-center" richColors />
      <div
        className="w-full max-w-sm rounded-2xl p-6 shadow-2xl"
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
            <KeyRound className="h-6 w-6" style={{ color: "#bfdbfe" }} />
          </div>
          <h1
            className="text-fs-lg font-semibold"
            style={{ color: "var(--admin-text-primary)" }}
          >
            استعادة كلمة المرور
          </h1>
          <p
            className="text-fs-sm mt-1 text-center leading-6"
            style={{ color: "var(--admin-text-muted)" }}
          >
            أدخل بريدك الإلكتروني لاستلام رمز مكوّن من 6 أرقام،
            <br />
            ثم استخدمه لتعيين كلمة مرور جديدة.
          </p>
        </div>

        {/* Send code section */}
        <div className="space-y-1.5 mb-4">
          <Label htmlFor="em" className="text-fs-sm" style={{ color: "var(--admin-text-secondary)" }}>
            البريد الإلكتروني
          </Label>
          <div className="flex gap-2">
            <div className="relative flex-1">
              <Input
                id="em"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="pr-9 text-left"
                style={{
                  background: "var(--admin-bg-input)",
                  border: "1px solid var(--admin-border)",
                  color: "var(--admin-text-primary)",
                }}
                dir="ltr"
              />
              <Mail
                className="absolute right-2 top-1/2 -translate-y-1/2 h-4 w-4"
                style={{ color: "var(--admin-text-muted)" }}
              />
            </div>
            <Button
              type="button"
              onClick={onSendCode}
              disabled={sending || !email || cooldown > 0}
              className="h-10 px-3 whitespace-nowrap"
              style={{
                background: "rgba(29,78,216,0.10)",
                border: "1px solid rgba(29,78,216,0.55)",
                color: "var(--admin-link, #1d4ed8)",
                opacity: cooldown > 0 ? 0.7 : 1,
              }}

            >
              {sending ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : cooldown > 0 ? (
                <>إعادة الإرسال بعد {formatCooldown(cooldown)}</>
              ) : (
                <>
                  <Send className="h-4 w-4 ml-1" />
                  {sentAt ? "إعادة إرسال الرمز" : "إرسال الرمز"}
                </>
              )}
            </Button>
          </div>
          {sentAt && (
            <p className="text-fs-xs" style={{ color: "var(--admin-text-muted)" }}>
              تم إرسال طلب الرمز. الرمز صالح لمدة 10 دقائق.
              {cooldown > 0 && ` — يمكنك إعادة الإرسال بعد ${formatCooldown(cooldown)}`}
            </p>
          )}
        </div>

        <form onSubmit={onSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label
              htmlFor="tok"
              className="text-fs-sm"
              style={{ color: "var(--admin-text-secondary)" }}
            >
              رمز الاستعادة (6 أرقام)
            </Label>
            <div className="relative">
              <Input
                id="tok"
                type={showToken ? "text" : "password"}
                autoComplete="one-time-code"
                inputMode="numeric"
                value={recoveryToken}
                onChange={(e) => setRecoveryToken(e.target.value)}
                placeholder="••••••"
                className="pl-9 text-left tracking-widest"
                style={{
                  background: "var(--admin-bg-input)",
                  border: "1px solid var(--admin-border)",
                  color: "var(--admin-text-primary)",
                }}
                dir="ltr"
              />
              <button
                type="button"
                onClick={() => setShowToken((s) => !s)}
                className="absolute left-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                tabIndex={-1}
                aria-label={showToken ? "إخفاء" : "إظهار"}
              >
                {showToken ? (
                  <EyeOff className="h-4 w-4" style={{ color: "var(--admin-text-muted)" }} />
                ) : (
                  <Eye className="h-4 w-4" style={{ color: "var(--admin-text-muted)" }} />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor="np"
              className="text-fs-sm"
              style={{ color: "var(--admin-text-secondary)" }}
            >
              كلمة المرور الجديدة
            </Label>
            <div className="relative">
              <Input
                id="np"
                type={showPw ? "text" : "password"}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
                placeholder="8 أحرف على الأقل"
                className="pl-9 text-left tracking-widest"
                style={{
                  background: "var(--admin-bg-input)",
                  border: "1px solid var(--admin-border)",
                  color: "var(--admin-text-primary)",
                }}
                dir="ltr"
              />
              <button
                type="button"
                onClick={() => setShowPw((s) => !s)}
                className="absolute left-2 top-1/2 -translate-y-1/2 p-1 rounded hover:bg-black/10 dark:hover:bg-white/10"
                tabIndex={-1}
                aria-label={showPw ? "إخفاء" : "إظهار"}
              >
                {showPw ? (
                  <EyeOff className="h-4 w-4" style={{ color: "var(--admin-text-muted)" }} />
                ) : (
                  <Eye className="h-4 w-4" style={{ color: "var(--admin-text-muted)" }} />
                )}
              </button>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label
              htmlFor="cp"
              className="text-fs-sm"
              style={{ color: "var(--admin-text-secondary)" }}
            >
              تأكيد كلمة المرور
            </Label>
            <Input
              id="cp"
              type={showPw ? "text" : "password"}
              autoComplete="new-password"
              value={confirmPassword}
              onChange={(e) => setConfirmPassword(e.target.value)}
              placeholder="أعد إدخال كلمة المرور"
              className="text-left tracking-widest"
              style={{
                background: "var(--admin-bg-input)",
                border: "1px solid var(--admin-border)",
                color: "var(--admin-text-primary)",
              }}
              dir="ltr"
            />
          </div>

          <Button
            type="submit"
            disabled={
              loading || !recoveryToken || !newPassword || !confirmPassword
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
              "تعيين كلمة مرور جديدة"
            )}
          </Button>

          <div className="text-center pt-1">
            <Link
              to="/q7v2m9x-portal"
              className="text-fs-sm inline-flex items-center gap-1 hover:underline"
              style={{ color: "var(--admin-text-muted)" }}
            >
              <ArrowRight className="h-3 w-3" />
              العودة لتسجيل الدخول
            </Link>
          </div>
        </form>
      </div>
    </main>
  );
}
