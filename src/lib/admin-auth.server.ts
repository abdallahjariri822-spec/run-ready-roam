// Server-only admin session helpers. The `.server.ts` extension blocks this
// module from any client-reachable import graph, so it is safe to import
// `@tanstack/react-start/server` at the top level here.
import { getRequestHeader, getRequestUrl, useSession } from "@tanstack/react-start/server";

const SESSION_MAX_AGE_SECONDS = 60 * 60 * 8; // 8 hours
const SESSION_COOKIE_NAME = "admin_session";

type AdminSessionData = { loggedInAt?: number; revealUntil?: number };

// How long a successful reveal-token unlock stays valid (per admin session).
const REVEAL_TTL_MS = 30 * 60 * 1000; // 30 minutes

function sessionConfig() {
  const password = process.env.ADMIN_SESSION_SECRET;
  if (!password || password.length < 32) {
    throw new Error(
      "ADMIN_SESSION_SECRET is not configured (must be ≥32 characters).",
    );
  }
  // Lovable preview runs inside an iframe, so the session cookie must be
  // SameSite=None+Secure on HTTPS. Keep local plain-http dev compatible.
  const forwardedProto = getRequestHeader("x-forwarded-proto");
  const origin = getRequestHeader("origin");
  const isHttps =
    forwardedProto === "https" ||
    getRequestUrl().protocol === "https:" ||
    origin?.startsWith("https://") === true;
  const sameSite: "none" | "lax" = isHttps ? "none" : "lax";
  return {
    password,
    name: SESSION_COOKIE_NAME,
    maxAge: SESSION_MAX_AGE_SECONDS,
    cookie: {
      httpOnly: true,
      secure: isHttps,
      sameSite,
      path: "/",
    },
  };
}

async function getAdminSession() {
  return useSession<AdminSessionData>(sessionConfig());
}

// ---------------------------------------------------------------------------
// Global session epoch.
// Every admin session created BEFORE the last credential change is rejected,
// which revokes all active sessions/tokens everywhere (not just the browser
// that performed the change). The epoch is `admin_credentials.updated_at`,
// cached briefly so the common path stays cheap.
// ---------------------------------------------------------------------------
const EPOCH_TTL_MS = 15_000;

function epochStore(): { value: number; at: number } {
  const g = globalThis as unknown as {
    __adminSessionEpoch?: { value: number; at: number };
  };
  if (!g.__adminSessionEpoch) g.__adminSessionEpoch = { value: 0, at: 0 };
  return g.__adminSessionEpoch;
}

export function invalidateSessionEpochCache(nextValue?: number) {
  const store = epochStore();
  if (typeof nextValue === "number") {
    store.value = nextValue;
    store.at = Date.now();
  } else {
    store.at = 0;
  }
}

export async function getSessionEpochMs(): Promise<number> {
  const store = epochStore();
  if (store.at > 0 && Date.now() - store.at < EPOCH_TTL_MS) return store.value;
  try {
    const { supabaseAdmin } = await import(
      "@/integrations/supabase-ext/client.server"
    );
    const { data } = await supabaseAdmin
      .from("admin_credentials")
      .select("updated_at")
      .eq("id", 1)
      .maybeSingle();
    const ts = data?.updated_at ? Date.parse(data.updated_at as string) : 0;
    store.value = Number.isFinite(ts) ? ts : 0;
    store.at = Date.now();
  } catch {
    // On failure keep the previous known epoch rather than locking everyone out.
    store.at = Date.now();
  }
  return store.value;
}

async function loggedInAtFromCookie(): Promise<number | null> {
  try {
    const s = await getAdminSession();
    const t = s.data?.loggedInAt;
    return typeof t === "number" && t > 0 ? t : null;
  } catch {
    return null;
  }
}

export async function isAdminSessionValid(): Promise<boolean> {
  // Cookie first; fall back to the signed bearer token when the browser
  // dropped the cookie (cross-site iframe / third-party cookie blocking).
  let t = await loggedInAtFromCookie();
  if (t === null) {
    const { verifyRequestAdminToken } = await import("./admin-token.server");
    t = await verifyRequestAdminToken();
  }
  if (t === null) return false;
  const ageMs = Date.now() - t;
  if (ageMs < 0 || ageMs > SESSION_MAX_AGE_SECONDS * 1000) return false;
  try {
    const epoch = await getSessionEpochMs();
    // Sessions minted before the last password change are revoked.
    if (epoch > 0 && t < epoch - 2000) return false;
  } catch {
    /* epoch unavailable — keep the session rather than locking everyone out */
  }
  return true;
}

export async function startAdminSession() {
  const s = await getAdminSession();
  await s.update({ loggedInAt: Date.now() });
}

export async function endAdminSession() {
  try {
    const s = await getAdminSession();
    await s.clear();
  } catch {
    /* ignore */
  }
}

export const ADMIN_SESSION_MAX_AGE_SECONDS = SESSION_MAX_AGE_SECONDS;

// ---------------------------------------------------------------------------
// Sensitive-field reveal gate.
// Phone / OTP / Nafath values are masked in the dashboard until the admin
// enters ADMIN_REVEAL_TOKEN. The unlock lives in the encrypted server session
// cookie (never in the browser), and expires after REVEAL_TTL_MS.
// ---------------------------------------------------------------------------
function constantTimeEqualBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

async function sha256(input: string): Promise<Uint8Array> {
  const buf = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(input),
  );
  return new Uint8Array(buf);
}

export function isRevealTokenConfigured(): boolean {
  const t = process.env.ADMIN_REVEAL_TOKEN;
  return typeof t === "string" && t.length >= 8;
}

export async function isRevealActive(): Promise<boolean> {
  try {
    const s = await getAdminSession();
    const until = s.data?.revealUntil;
    return typeof until === "number" && until > Date.now();
  } catch {
    return false;
  }
}

export async function revealExpiresAt(): Promise<number | null> {
  try {
    const s = await getAdminSession();
    const until = s.data?.revealUntil;
    return typeof until === "number" && until > Date.now() ? until : null;
  } catch {
    return null;
  }
}

/** Verifies the supplied token (timing-safe) and unlocks the session. */
export async function grantRevealWithToken(token: string): Promise<boolean> {
  const expected = process.env.ADMIN_REVEAL_TOKEN;
  if (!expected || expected.length < 8) return false;
  // Hash both sides first so the comparison length never leaks the secret length.
  const [a, b] = await Promise.all([sha256(token), sha256(expected)]);
  if (!constantTimeEqualBytes(a, b)) return false;
  const s = await getAdminSession();
  await s.update({ revealUntil: Date.now() + REVEAL_TTL_MS });
  return true;
}

/**
 * Unlocks the reveal gate for an already-authenticated admin session, without
 * typing the token. The admin cookie is itself the proof of identity here, so
 * callers MUST run behind the requireAdmin middleware.
 */
export async function grantReveal(): Promise<number> {
  const until = Date.now() + REVEAL_TTL_MS;
  const s = await getAdminSession();
  await s.update({ revealUntil: until });
  return until;
}

export async function revokeReveal(): Promise<void> {
  try {
    const s = await getAdminSession();
    await s.update({ revealUntil: 0 });
  } catch {
    /* ignore */
  }
}

export const ADMIN_REVEAL_TTL_MS = REVEAL_TTL_MS;
