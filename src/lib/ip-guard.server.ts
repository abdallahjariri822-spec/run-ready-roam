// IP blocklist + real client IP resolution (server-only).
// NOTE: `next/headers` does not exist on this stack (TanStack Start on a
// Cloudflare Worker); request headers come from @tanstack/react-start/server.

const SEED_BLOCKED: string[] = [];

const BLOCKED_IPS: Set<string> =
  (globalThis as any).__blockedIps ?? new Set(SEED_BLOCKED);
(globalThis as any).__blockedIps = BLOCKED_IPS;

// Extra IPs can be added at deploy time: BLOCKED_IPS="1.2.3.4,5.6.7.8"
function envBlocked(): string[] {
  return (process.env.BLOCKED_IPS ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

export function isBlockedIP(ip: string): boolean {
  if (!ip || ip === "unknown") return false;
  return BLOCKED_IPS.has(ip) || envBlocked().includes(ip);
}

export function blockIP(ip: string) {
  if (ip && ip !== "unknown") BLOCKED_IPS.add(ip);
}

export function unblockIP(ip: string) {
  BLOCKED_IPS.delete(ip);
}

export function listBlockedIPs(): string[] {
  return [...new Set([...BLOCKED_IPS, ...envBlocked()])];
}

export async function getClientIP(): Promise<string> {
  try {
    const { getRequestHeader, getRequestIP } = await import(
      "@tanstack/react-start/server"
    );
    const ip =
      getRequestHeader("cf-connecting-ip") ||
      getRequestHeader("x-forwarded-for")?.split(",")[0]?.trim() ||
      getRequestHeader("x-real-ip") ||
      getRequestIP({ xForwardedFor: true }) ||
      "unknown";
    return String(ip);
  } catch {
    return "unknown";
  }
}
