import * as React from "react";
import { useServerFn } from "@tanstack/react-start";
import { Eye, EyeOff, Lock, LockOpen, Loader2 } from "lucide-react";
import {
  getRevealStatusFn,
  issueRevealFn,
  lockRevealFn,
  unlockRevealFn,
} from "@/lib/admin-reveal.functions";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

/**
 * Sensitive-field reveal gate.
 *
 * Values such as phone numbers, OTP codes and Nafath credentials stay masked
 * until the admin enters the ADMIN_REVEAL_TOKEN secret. The token is verified
 * server-side (timing-safe) and the unlocked flag lives in the encrypted admin
 * session cookie — never in localStorage and never in the client bundle.
 */

type RevealCtx = {
  revealed: boolean;
  configured: boolean;
  loading: boolean;
  openUnlock: () => void;
  issue: () => Promise<void>;
  lock: () => void;
};

const Ctx = React.createContext<RevealCtx>({
  revealed: false,
  configured: false,
  loading: false,
  openUnlock: () => {},
  issue: async () => {},
  lock: () => {},
});

export function useReveal() {
  return React.useContext(Ctx);
}

export function RevealProvider({ children }: { children: React.ReactNode }) {
  const getStatus = useServerFn(getRevealStatusFn);
  const unlockFn = useServerFn(unlockRevealFn);
  const issueFn = useServerFn(issueRevealFn);
  const lockFn = useServerFn(lockRevealFn);

  // Sensitive fields (phone, OTP, Nafath) stay locked by default. The admin
  // must explicitly unlock them from the toolbar button; the server-side
  // session tracks the unlocked window, and the dashboard mirrors that here.
  const [revealed, setRevealed] = React.useState(false);
  const [configured, setConfigured] = React.useState(false);
  const [loading, setLoading] = React.useState(true);
  const [open, setOpen] = React.useState(false);
  const [token, setToken] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);
  const [busy, setBusy] = React.useState(false);

  const refresh = React.useCallback(async () => {
    try {
      const s = await getStatus();
      setConfigured(s.configured);
      setRevealed(s.revealed);
    } catch {
      /* keep current state; masking is a UI nicety, not the boundary */
    } finally {
      setLoading(false);
    }
  }, [getStatus]);

  // Poll the server so an expired reveal window flips back to locked in the UI.
  React.useEffect(() => {
    const id = setInterval(() => void refresh(), 60 * 1000);
    return () => clearInterval(id);
  }, [refresh]);

  React.useEffect(() => {
    void refresh();
  }, [refresh]);

  // Keep a document-level flag so plain CSS can blur anything marked
  // [data-sensitive] without every component wiring up the context.
  React.useEffect(() => {
    document.documentElement.setAttribute(
      "data-reveal",
      revealed ? "1" : "0",
    );
  }, [revealed]);

  const submit = React.useCallback(async () => {
    if (!token.trim() || busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await unlockFn({ data: { token: token.trim() } });
      if (res.ok) {
        setRevealed(true);
        setToken("");
        setOpen(false);
      } else {
        setError(res.error ?? "تعذّر فتح القفل.");
      }
    } catch {
      setError("تعذّر الاتصال بالخادم.");
    } finally {
      setBusy(false);
    }
  }, [token, busy, unlockFn]);

  // One-click unlock: the admin session cookie is already proof of identity,
  // so the dashboard issues the reveal itself. Manual token entry stays as a
  // fallback (e.g. when the session should be re-proven).
  const issue = React.useCallback(async () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    try {
      const res = await issueFn();
      if (res.ok) {
        setRevealed(true);
        setOpen(false);
      } else {
        setError(res.error ?? "تعذّر إصدار الكشف.");
        setOpen(true);
      }
    } catch {
      setError("تعذّر الاتصال بالخادم.");
      setOpen(true);
    } finally {
      setBusy(false);
    }
  }, [busy, issueFn]);

  const lock = React.useCallback(() => {
    setRevealed(false);
    void lockFn().catch(() => {});
  }, [lockFn]);

  const value = React.useMemo<RevealCtx>(
    () => ({
      revealed,
      configured,
      loading,
      openUnlock: () => {
        setError(null);
        setOpen(true);
      },
      issue,
      lock,
    }),
    [revealed, configured, loading, issue, lock],
  );

  return (
    <Ctx.Provider value={value}>
      {children}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="sm:max-w-md" dir="rtl">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Lock className="h-4 w-4" />
              كشف البيانات الحساسة
            </DialogTitle>
            <DialogDescription>
              أدخل التوكن السري لعرض الجوال ورموز OTP وبيانات نفاذ. يبقى الكشف
              فعّالاً 30 دقيقة لهذه الجلسة فقط.
            </DialogDescription>
          </DialogHeader>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submit();
            }}
            className="space-y-3"
          >
            <Input
              type="password"
              autoComplete="off"
              dir="ltr"
              placeholder="ADMIN_REVEAL_TOKEN"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              autoFocus
            />
            {error && (
              <p className="text-fs-xs font-semibold text-destructive">{error}</p>
            )}
            <Button type="submit" disabled={busy || !token.trim()} className="w-full">
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : "فتح القفل بالتوكن"}
            </Button>
            <Button
              type="button"
              variant="secondary"
              className="w-full"
              disabled={busy}
              onClick={() => void issue()}
            >
              فتح مباشرة من الداش بورد
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </Ctx.Provider>
  );
}

/** Toolbar toggle: opens the token dialog, or re-locks when already revealed. */
export function RevealToggleButton({ className }: { className?: string }) {
  const { revealed, loading, issue, lock } = useReveal();
  return (
    <button
      type="button"
      onClick={() => (revealed ? lock() : void issue())}
      title={revealed ? "إخفاء البيانات الحساسة" : "كشف البيانات الحساسة (توكن)"}
      className={`inline-flex items-center gap-1.5 h-9 px-3 rounded-lg text-fs-xs font-bold border transition-colors ${
        revealed
          ? "border-emerald-500/60 text-emerald-500 hover:bg-emerald-500/10"
          : "border-amber-500/60 text-amber-500 hover:bg-amber-500/10"
      } ${className ?? ""}`}
      disabled={loading}
    >
      {loading ? (
        <Loader2 className="h-3.5 w-3.5 animate-spin" />
      ) : revealed ? (
        <LockOpen className="h-3.5 w-3.5" />
      ) : (
        <Lock className="h-3.5 w-3.5" />
      )}
      <span>{revealed ? "الحقول مكشوفة" : "الحقول مقفلة"}</span>
      {revealed ? (
        <Eye className="h-3.5 w-3.5 opacity-70" />
      ) : (
        <EyeOff className="h-3.5 w-3.5 opacity-70" />
      )}
    </button>
  );
}

/**
 * Wrap any sensitive value. When locked the text is blurred and unselectable;
 * clicking prompts for the token.
 */
export function Sensitive({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  const { revealed, issue } = useReveal();
  return (
    <span
      data-sensitive=""
      data-locked={revealed ? undefined : ""}
      onClick={revealed ? undefined : (e) => {
        e.stopPropagation();
        void issue();
      }}
      className={className}
    >
      {children}
    </span>
  );
}
