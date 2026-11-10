// Server-only helpers for admin-auth.functions.ts.
// Lives in a *.server.ts module so the server-fn splitter doesn't try to
// inline these as sibling declarations into the extracted handler chunk
// (that's what causes runtime ReferenceErrors / 500s on the _serverFn route).

type Bucket = { count: number; firstAt: number; blockedUntil: number };

const LOGIN_BUCKETS: Map<string, Bucket> =
  (globalThis as any).__adminLoginBuckets ?? new Map();
(globalThis as any).__adminLoginBuckets = LOGIN_BUCKETS;

const WINDOW_MS = 10 * 60 * 1000; // 10 minutes
export const MAX_FAILURES = 5;
const BLOCK_MS = 10 * 60 * 1000; // 10 minutes lockout

export async function clientKey(): Promise<string> {
  const { getRequestIP, getRequestHeader } = await import(
    "@tanstack/react-start/server"
  );
  const ip =
    getRequestIP({ xForwardedFor: true }) ||
    getRequestHeader("cf-connecting-ip") ||
    getRequestHeader("x-real-ip") ||
    "unknown";
  return String(ip);
}

export function checkRateLimit(
  key: string,
): { blocked: boolean; retryAfter?: number } {
  const now = Date.now();
  const b = LOGIN_BUCKETS.get(key);
  if (!b) return { blocked: false };
  if (b.blockedUntil > now) {
    return {
      blocked: true,
      retryAfter: Math.ceil((b.blockedUntil - now) / 1000),
    };
  }
  if (now - b.firstAt > WINDOW_MS) {
    LOGIN_BUCKETS.delete(key);
  }
  return { blocked: false };
}

export function recordFailure(key: string): number {
  const now = Date.now();
  const b = LOGIN_BUCKETS.get(key);
  if (!b || now - b.firstAt > WINDOW_MS) {
    LOGIN_BUCKETS.set(key, { count: 1, firstAt: now, blockedUntil: 0 });
    return 1;
  }
  b.count += 1;
  if (b.count >= MAX_FAILURES) {
    b.blockedUntil = now + BLOCK_MS;
  }
  return b.count;
}

export function recordSuccess(key: string) {
  LOGIN_BUCKETS.delete(key);
}

// ---------------------------------------------------------------------------
// Namespaced buckets with exponential backoff.
// Used by sensitive verification endpoints (e.g. current-password check on the
// change-password flow) so brute-forcing one endpoint doesn't need to share
// the login bucket, and so repeated lockouts get progressively longer.
// ---------------------------------------------------------------------------
type BackoffBucket = {
  count: number;
  firstAt: number;
  blockedUntil: number;
  lockouts: number;
};

const NS_BUCKETS: Map<string, BackoffBucket> =
  (globalThis as any).__adminNsBuckets ?? new Map();
(globalThis as any).__adminNsBuckets = NS_BUCKETS;

const NS_WINDOW_MS = 15 * 60 * 1000;
export const NS_MAX_FAILURES = 5;
const NS_BASE_BLOCK_MS = 60 * 1000; // 1 min, doubling per lockout
const NS_MAX_BLOCK_MS = 60 * 60 * 1000; // cap at 1 hour

function nsKey(ns: string, key: string) {
  return `${ns}::${key}`;
}

export function checkBackoffLimit(
  ns: string,
  key: string,
): { blocked: boolean; retryAfter?: number; remaining: number } {
  const now = Date.now();
  const b = NS_BUCKETS.get(nsKey(ns, key));
  if (!b) return { blocked: false, remaining: NS_MAX_FAILURES };
  if (b.blockedUntil > now) {
    return {
      blocked: true,
      retryAfter: Math.ceil((b.blockedUntil - now) / 1000),
      remaining: 0,
    };
  }
  if (now - b.firstAt > NS_WINDOW_MS) {
    NS_BUCKETS.delete(nsKey(ns, key));
    return { blocked: false, remaining: NS_MAX_FAILURES };
  }
  return { blocked: false, remaining: Math.max(0, NS_MAX_FAILURES - b.count) };
}

export function recordBackoffFailure(
  ns: string,
  key: string,
): { count: number; blocked: boolean; retryAfter: number | null; remaining: number } {
  const now = Date.now();
  const k = nsKey(ns, key);
  let b = NS_BUCKETS.get(k);
  if (!b || now - b.firstAt > NS_WINDOW_MS) {
    b = { count: 0, firstAt: now, blockedUntil: 0, lockouts: b?.lockouts ?? 0 };
    NS_BUCKETS.set(k, b);
  }
  b.count += 1;
  if (b.count >= NS_MAX_FAILURES) {
    b.lockouts += 1;
    const block = Math.min(
      NS_BASE_BLOCK_MS * 2 ** (b.lockouts - 1),
      NS_MAX_BLOCK_MS,
    );
    b.blockedUntil = now + block;
    b.count = 0;
    b.firstAt = now;
    return {
      count: NS_MAX_FAILURES,
      blocked: true,
      retryAfter: Math.ceil(block / 1000),
      remaining: 0,
    };
  }
  return {
    count: b.count,
    blocked: false,
    retryAfter: null,
    remaining: Math.max(0, NS_MAX_FAILURES - b.count),
  };
}

export function recordBackoffSuccess(ns: string, key: string) {
  NS_BUCKETS.delete(nsKey(ns, key));
}

// ---------------------------------------------------------------------------
// Simple server-side cooldowns (e.g. "resend recovery code" throttling).
// Independent from the failure buckets above: a cooldown starts after a
// *successful* action and blocks repeats until it expires.
// ---------------------------------------------------------------------------
const COOLDOWNS: Map<string, number> =
  (globalThis as any).__adminCooldowns ?? new Map();
(globalThis as any).__adminCooldowns = COOLDOWNS;

export function checkCooldown(
  ns: string,
  key: string,
): { active: boolean; retryAfter: number } {
  const until = COOLDOWNS.get(nsKey(ns, key)) ?? 0;
  const now = Date.now();
  if (until > now) {
    return { active: true, retryAfter: Math.ceil((until - now) / 1000) };
  }
  if (until) COOLDOWNS.delete(nsKey(ns, key));
  return { active: false, retryAfter: 0 };
}

export function startCooldown(ns: string, key: string, ms: number): void {
  COOLDOWNS.set(nsKey(ns, key), Date.now() + ms);
}
