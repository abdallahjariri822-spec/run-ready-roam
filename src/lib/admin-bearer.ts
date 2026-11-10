// Client-side holder for the admin bearer token (cookie fallback).
// See src/lib/admin-token.server.ts for why this exists.
import { createMiddleware } from "@tanstack/react-start";

const KEY = "admin_session_token";

export function getAdminToken(): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function setAdminToken(token: string | null | undefined): void {
  if (typeof window === "undefined") return;
  try {
    if (token) window.sessionStorage.setItem(KEY, token);
    else window.sessionStorage.removeItem(KEY);
  } catch {
    /* storage unavailable — cookie path still works */
  }
}

export function clearAdminToken(): void {
  setAdminToken(null);
}

/** Attaches `x-admin-token` to every server-function RPC when present. */
export const attachAdminToken = createMiddleware({ type: "function" }).client(
  async ({ next }) => {
    const token = getAdminToken();
    return next({ headers: token ? { "x-admin-token": token } : {} });
  },
);
