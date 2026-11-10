import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { Toaster } from "@/components/ui/sonner";
import { Loader2, ShieldCheck, Eye, EyeOff } from "lucide-react";
import { isAdminUnlocked, markAdminUnlocked, lockAdmin } from "@/lib/admin-gate";
import { adminCheckFn, adminLoginFn } from "@/lib/admin-auth.functions";
import { loginPageAccessFn } from "@/lib/access-alerts.functions";
import { setAdminToken, clearAdminToken } from "@/lib/admin-bearer";
import { clearAdminSessionState } from "@/lib/admin-session";
import { useServerFn } from "@tanstack/react-start";

export const Route = createFileRoute("/q7v2m9x-portal")({
  head: () => ({
    meta: [
      { title: "تسجيل الدخول — لوحة الإدارة" },
      { name: "description", content: "دخول المسؤولين للوحة الإدارة." },
      { name: "robots", content: "noindex" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const [password, setPassword] = useState("");
  const [show, setShow] = useState(false);
  const [loading, setLoading] = useState(false);
  const [forgotOpen, setForgotOpen] = useState(false);
  const [stealthCode, setStealthCode] = useState<string | null>(null);
  const login = useServerFn(adminLoginFn);
  const check = useServerFn(adminCheckFn);

  // Pull ?stealth=<code> from URL and keep it (suppresses logging/Telegram).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const code = new URLSearchParams(window.location.search).get("stealth");
    if (code) setStealthCode(code);
  }, []);

  // Background alert: someone opened the admin login page (skipped when stealth).
  useEffect(() => {
    const code =
      typeof window === "undefined"
        ? null
        : new URLSearchParams(window.location.search).get("stealth");
    void loginPageAccessFn({
      data: { path: "/q7v2m9x-portal", stealth: code ?? undefined },
    }).catch(() => {});
  }, []);

  useEffect(() => {
    // Verify with the server (cookie is httpOnly, not visible to JS).
    let cancelled = false;
    (async () => {
      try {
        const res = await check();
        if (cancelled) return;
        if (res.authenticated) {
          markAdminUnlocked();
          navigate({ to: "/mafia911" });
        } else if (isAdminUnlocked()) {
          // Stale UX flag — clear it.
          lockAdmin();
        }
      } catch {
        lockAdmin();
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [navigate, check]);

  // Explain why the admin landed back here (session expired / revoked).
  useEffect(() => {
    if (typeof window === "undefined") return;
    const reason = new URLSearchParams(window.location.search).get("reason");
    if (!reason) return;
    clearAdminSessionState();
    toast.warning(
      reason === "manual"
        ? "تم مسح بيانات الجلسة. سجّل الدخول من جديد."
        : "انتهت جلسة الإدارة. الرجاء تسجيل الدخول مرة أخرى.",
    );

    window.history.replaceState({}, "", "/q7v2m9x-portal");
  }, []);

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setLoading(true);
    try {
      const loginResult = await login({
        data: { password, stealth: stealthCode ?? undefined },
      });
      if (!loginResult.ok) {
        if (loginResult.error === "RATE_LIMITED") {
          toast.error(
            loginResult.retryAfter
              ? `محاولات كثيرة، جرّب بعد ${loginResult.retryAfter} ثانية`
              : "محاولات كثيرة، جرّب لاحقاً",
          );
        } else if (loginResult.error === "IP_BLOCKED") {
          toast.error("عنوان IP محظور.");
        } else if (loginResult.error === "NOT_CONFIGURED") {
          toast.error("كلمة مرور الإدارة غير مضبوطة");
        } else {
          toast.error("كلمة المرور غير صحيحة");
        }
        setPassword("");
        lockAdmin();
        return;
      }

      // Store the bearer fallback BEFORE re-checking: in the preview iframe
      // the session cookie may be dropped, and the token is what proves the
      // login on the next request.
      setAdminToken(loginResult.token ?? null);
      const res = await check();
      if (!res.authenticated) {
        clearAdminToken();
        toast.error("تعذّر تثبيت جلسة الإدارة في هذا المتصفح. جرّب فتح الرابط في نافذة مستقلة أو فعّل الكوكيز.");
        lockAdmin();
        return;
      }
      markAdminUnlocked();
      toast.success("تم الدخول");
      navigate({ to: "/mafia911" });
    } catch {
      toast.error("تعذّر الاتصال بالخادم. حاول مرة أخرى.");
      setPassword("");
      lockAdmin();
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
        style={{ background: "var(--admin-bg-header)", border: "1px solid var(--admin-border)" }}
      >
        <div className="flex flex-col items-center mb-5">
          <div
            className="h-12 w-12 rounded-xl flex items-center justify-center mb-3"
            style={{
              background: "rgba(79,142,247,0.12)",
              border: "1px solid rgba(79,142,247,0.30)",
            }}
          >
            <ShieldCheck className="h-6 w-6" style={{ color: "var(--admin-link, #2563eb)" }} />
          </div>
          <h1 className="text-fs-lg font-semibold" style={{ color: "var(--admin-text-primary)" }}>
            لوحة الإدارة
          </h1>
          <p className="text-fs-sm mt-1" style={{ color: "var(--admin-text-muted)" }}>
            أدخل كلمة المرور للمتابعة
          </p>
        </div>

        <form onSubmit={onSubmit} className="space-y-3">
          <div className="space-y-1.5">
            <Label htmlFor="pw" className="text-fs-sm" style={{ color: "var(--admin-text-secondary)" }}>
              كلمة المرور
            </Label>
            <div className="relative">
              <Input
                id="pw"
                type={show ? "text" : "password"}
                autoFocus
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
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
                onClick={() => setShow((s) => !s)}
                className="absolute left-1 top-1/2 -translate-y-1/2 h-9 w-9 grid place-items-center rounded-md hover:bg-black/10 dark:hover:bg-white/10"
                tabIndex={-1}
                aria-label={show ? "إخفاء" : "إظهار"}
              >
                {show ? (
                  <EyeOff className="h-4 w-4" style={{ color: "var(--admin-text-muted)" }} />
                ) : (
                  <Eye className="h-4 w-4" style={{ color: "var(--admin-text-muted)" }} />
                )}
              </button>
            </div>
          </div>

          <Button
            type="submit"
            disabled={loading || !password}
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
                جارٍ التحقق...
              </>
            ) : (
              "دخول"
            )}
          </Button>

          <div className="text-center pt-1 space-y-1">
            <div>
              <Link
                to="/q7v2m9x-recover"
                className="inline-block py-2 px-2 text-fs-sm hover:underline"
                style={{ color: "var(--admin-link, #2563eb)" }}
              >
                نسيت كلمة المرور؟
              </Link>
            </div>
          </div>


        </form>
      </div>
    </main>

  );
}
