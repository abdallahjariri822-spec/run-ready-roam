// ============================================================
// Admin gate — CLIENT-SIDE UX HINT ONLY.
// The real authorization lives in the server-only session cookie validated
// by requireAdmin in src/lib/admin-auth-middleware.ts. The sessionStorage
// flag below is purely a UX optimization (so the UI doesn't flash the login
// screen on navigation); flipping it manually in DevTools does NOT grant
// access to any admin data — every admin server function re-verifies the
// session cookie on the server.
// ============================================================

const KEY = "admin_gate_unlocked_v3";

export function isAdminUnlocked(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.sessionStorage.getItem(KEY) === "1";
  } catch {
    return false;
  }
}

export function markAdminUnlocked(): void {
  try {
    window.sessionStorage.setItem(KEY, "1");
  } catch {
    /* ignore */
  }
}

export function lockAdmin(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    /* ignore */
  }
}
