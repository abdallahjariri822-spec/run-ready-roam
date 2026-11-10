// Generic in-memory rate limiter (server-only).
// Kept in a *.server.ts module so the server-fn splitter never inlines it
// into an extracted handler chunk.

type Rec = { count: number; resetAt: number; blocked: boolean };

const store: Map<string, Rec> =
  (globalThis as any).__genericRateLimitStore ?? new Map();
(globalThis as any).__genericRateLimitStore = store;

export function rateLimit(
  key: string,
  max = 5,
  windowMs = 15 * 60 * 1000,
  blockMs = 60 * 60 * 1000,
): { allowed: boolean; retryAfter?: number } {
  const now = Date.now();
  const rec = store.get(key);

  if (rec?.blocked && now < rec.resetAt) {
    return { allowed: false, retryAfter: Math.ceil((rec.resetAt - now) / 1000) };
  }

  if (!rec || now > rec.resetAt) {
    store.set(key, { count: 1, resetAt: now + windowMs, blocked: false });
    return { allowed: true };
  }

  rec.count++;
  if (rec.count > max) {
    rec.blocked = true;
    rec.resetAt = now + blockMs;
    return { allowed: false, retryAfter: Math.ceil(blockMs / 1000) };
  }

  return { allowed: true };
}

/** Clears a key (e.g. after a successful authentication). */
export function rateLimitReset(key: string) {
  store.delete(key);
}
