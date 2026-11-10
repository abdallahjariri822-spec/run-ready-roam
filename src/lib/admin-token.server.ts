// ---------------------------------------------------------------------------
// Bearer-token fallback for the admin session.
//
// The primary session lives in an httpOnly cookie. Inside the Lovable preview
// the dashboard runs in a cross-site iframe, and browsers that block
// third-party cookies silently drop it — the login succeeds on the server but
// the very next request looks unauthenticated ("wrong password" to the admin).
//
// To stay usable there, a successful login ALSO mints a short-lived
// HMAC-signed token that the client echoes back in the `x-admin-token`
// header. The token is signed with ADMIN_SESSION_SECRET, carries its own
// issued-at timestamp, and is subject to the same 8h TTL and global
// session-epoch revocation as the cookie.
// ---------------------------------------------------------------------------
import { getRequestHeader } from "@tanstack/react-start/server";

const TTL_MS = 60 * 60 * 8 * 1000; // 8 hours — matches the cookie

function secret(): string | null {
  const s = process.env.ADMIN_SESSION_SECRET;
  return s && s.length >= 32 ? s : null;
}

async function sign(payload: string, key: string): Promise<string> {
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(key),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign(
    "HMAC",
    cryptoKey,
    new TextEncoder().encode(payload),
  );
  return Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length === eb.length ? 0 : 1;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

/** Mints a signed `<issuedAt>.<hmac>` token. Returns null when unconfigured. */
export async function mintAdminToken(): Promise<string | null> {
  const key = secret();
  if (!key) return null;
  const issuedAt = String(Date.now());
  return `${issuedAt}.${await sign(issuedAt, key)}`;
}

/** Verifies a token string; returns its issuedAt or null when invalid. */
export async function verifyAdminToken(
  token: string | null | undefined,
): Promise<number | null> {
  const key = secret();
  if (!key || !token) return null;
  const [issuedAtRaw, sig] = token.split(".");
  if (!issuedAtRaw || !sig) return null;
  const issuedAt = Number(issuedAtRaw);
  if (!Number.isFinite(issuedAt)) return null;
  const age = Date.now() - issuedAt;
  if (age < 0 || age > TTL_MS) return null;
  const expected = await sign(issuedAtRaw, key);
  return timingSafeEqual(sig, expected) ? issuedAt : null;
}

/** Reads and verifies the token carried by the current request, if any. */
export async function verifyRequestAdminToken(): Promise<number | null> {
  try {
    return await verifyAdminToken(getRequestHeader("x-admin-token"));
  } catch {
    return null;
  }
}

export const ADMIN_TOKEN_TTL_MS = TTL_MS;
