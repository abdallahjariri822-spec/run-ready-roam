import { useEffect, useState, type ReactNode } from "react";
import {
  ensureAdminSession,
  installAdminUnauthorizedHandler,
} from "@/lib/admin-session";

/**
 * Unified admin gate used by every `/mafia911*` route.
 *
 * The only source of truth is the httpOnly admin session cookie verified
 * server-side by `adminCheckFn`. Any client-side flag can be stale (after
 * a password change, expired cookie, or manual devtools edit) and is
 * treated as untrusted here. On failure we wipe local state and hard-
 * navigate to `/q7v2m9x-portal` so no in-flight protected query keeps a blank
 * admin shell mounted.
 */
export function useAdminGuard() {
  const [allowed, setAllowed] = useState(false);
  const [checking, setChecking] = useState(true);

  useEffect(() => {
    let cancelled = false;
    const uninstall = installAdminUnauthorizedHandler();
    (async () => {
      const ok = await ensureAdminSession("expired");
      if (cancelled) return;
      setAllowed(ok);
      setChecking(false);
    })();
    return () => {
      cancelled = true;
      uninstall();
    };
  }, []);

  return { allowed, checking };
}

export function AdminGuardLoading() {
  return (
    <main
      dir="rtl"
      className="min-h-screen grid place-items-center bg-background text-foreground"
    >
      <p className="text-fs-md text-muted-foreground">جاري التحقّق من الصلاحيات…</p>
    </main>
  );
}

/**
 * Wrap any admin page component with `<AdminGuard>...</AdminGuard>` to
 * automatically require an admin session before rendering children.
 */
export function AdminGuard({ children }: { children: ReactNode }) {
  const { allowed, checking } = useAdminGuard();
  if (checking || !allowed) return <AdminGuardLoading />;
  return <>{children}</>;
}
