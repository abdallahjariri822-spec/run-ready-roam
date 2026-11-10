// Client-safe wrapper. The actual session logic lives in
// `./admin-auth.server` (blocked from client bundles by the `.server.ts`
// extension) and is loaded lazily inside server-only callbacks/handlers.
import { createMiddleware } from "@tanstack/react-start";

// Re-export helpers as async wrappers that dynamic-import the server module
// only when invoked (server-fn handler bodies are stripped from the client
// bundle, so the dynamic import never reaches the client).
export async function isAdminSessionValid(): Promise<boolean> {
  const m = await import("./admin-auth.server");
  return m.isAdminSessionValid();
}

export async function startAdminSession(): Promise<void> {
  const m = await import("./admin-auth.server");
  return m.startAdminSession();
}

export async function endAdminSession(): Promise<void> {
  const m = await import("./admin-auth.server");
  return m.endAdminSession();
}

/**
 * Middleware that gates a server function behind a valid admin session cookie.
 * On failure throws a 401 Response — handler never runs and no data is returned.
 */
export const requireAdmin = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    // 1) Hard IP blocklist + throttling for every protected admin server fn.
    const { adminIpGate, adminIpGateReset } = await import(
      "./admin-ip-gate.server"
    );
    const gate = await adminIpGate("admin_fn", 300, 15 * 60 * 1000, 30 * 60 * 1000);
    if (!gate.ok) {
      throw new Error("UNAUTHORIZED_ADMIN");
    }

    const { isAdminSessionValid } = await import("./admin-auth.server");
    const ok = await isAdminSessionValid();
    if (!ok) {
      const { notifyAdminEventAsync } = await import("./telegram.server");
      notifyAdminEventAsync(gate.ip, "failed", "Invalid/expired admin session");
      const { logSecurityEvent } = await import("./security-audit.server");
      await logSecurityEvent({
        event_type: "admin_access_denied",
        description: "رفض وصول إلى دالة إدارية بدون جلسة أدمن صالحة",
      });
      // Return a structured error instead of throwing a Response so client
      // callers get a normal rejected promise with a readable message
      // (avoids "[object Response]" runtime errors in the overlay).
      throw new Error("UNAUTHORIZED_ADMIN");
    }
    adminIpGateReset("admin_fn", gate.ip);
    return next();
  },
);



export const ADMIN_SESSION_MAX_AGE_SECONDS = 60 * 60 * 8;
