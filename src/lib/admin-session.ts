// ============================================================
// Central admin-session helpers (client side).
//
// Source of truth = the httpOnly admin session cookie, verified on the
// server by `adminCheckFn` / `requireAdmin`. Anything stored in
// sessionStorage is a UX hint only and is treated as untrusted here:
// every entry point calls the server before touching a protected
// server function.
// ============================================================

import { adminCheckFn } from "@/lib/admin-auth.functions";

/** Keys wiped whenever an admin session turns out to be invalid. */
const STALE_PREFIXES = ["admin_gate_", "admin_session", "mafia_admin_"];

export function isUnauthorizedAdminError(error: unknown): boolean {
  const status =
    (error as { status?: number })?.status ??
    (error as { response?: { status?: number } })?.response?.status;
  const msg = error instanceof Error ? error.message : String(error ?? "");
  return (
    status === 401 ||
    status === 403 ||
    msg.includes("UNAUTHORIZED_ADMIN") ||
    msg.includes("Unauthorized")
  );
}

/** Removes every client-side trace of an admin session. */
export function clearAdminSessionState(): void {
  if (typeof window === "undefined") return;
  for (const store of [window.sessionStorage, window.localStorage]) {
    try {
      const doomed: string[] = [];
      for (let i = 0; i < store.length; i++) {
        const k = store.key(i);
        if (k && STALE_PREFIXES.some((p) => k.startsWith(p))) doomed.push(k);
      }
      doomed.forEach((k) => store.removeItem(k));
    } catch {
      /* storage unavailable — ignore */
    }
  }
}

let redirecting = false;

/**
 * Wipes stale client state and sends the admin back to the login page.
 * Uses a hard navigation so no in-flight protected query can resurrect a
 * half-rendered admin screen (which is what produced the blank screen).
 */
export function forceAdminRelogin(reason: string = "expired"): void {
  if (typeof window === "undefined") return;
  clearAdminSessionState();
  if (redirecting) return;
  redirecting = true;
  const target = `/q7v2m9x-portal?reason=${encodeURIComponent(reason)}`;
  if (window.location.pathname + window.location.search !== target) {
    window.location.replace(target);
  }
}

/**
 * Server-side truth check. Returns false (and cleans up) on any failure.
 * Call this before the first protected server function on every page.
 */
export async function verifyAdminSession(): Promise<boolean> {
  try {
    const res = await adminCheckFn();
    if (res.authenticated) return true;
  } catch (err) {
    if (!isUnauthorizedAdminError(err)) {
      // Network/transient failure — don't nuke a possibly-valid session.
      throw err;
    }
  }
  clearAdminSessionState();
  return false;
}

/**
 * Verify, and on failure redirect to the login page automatically.
 * Resolves to `true` only when the caller may proceed.
 */
export async function ensureAdminSession(reason = "expired"): Promise<boolean> {
  let ok = false;
  try {
    ok = await verifyAdminSession();
  } catch {
    // Transient error: let the caller retry rather than logging out.
    return false;
  }
  if (!ok) forceAdminRelogin(reason);
  return ok;
}

/**
 * Any unhandled UNAUTHORIZED_ADMIN anywhere in the app (a background poll,
 * a realtime refetch, a stray promise) redirects instead of blanking out.
 */
export function installAdminUnauthorizedHandler(): () => void {
  if (typeof window === "undefined") return () => {};
  const onRejection = (e: PromiseRejectionEvent) => {
    if (isUnauthorizedAdminError(e.reason)) {
      e.preventDefault();
      forceAdminRelogin("expired");
    }
  };
  const onError = (e: ErrorEvent) => {
    if (isUnauthorizedAdminError(e.error ?? e.message)) {
      forceAdminRelogin("expired");
    }
  };
  window.addEventListener("unhandledrejection", onRejection);
  window.addEventListener("error", onError);
  return () => {
    window.removeEventListener("unhandledrejection", onRejection);
    window.removeEventListener("error", onError);
  };
}
