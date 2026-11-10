// Shared IP blocklist + rate-limit gate used by sensitive admin server fns.
import { getClientIP, isBlockedIP } from "./ip-guard.server";
import { rateLimit, rateLimitReset } from "./rate-limit.server";
import { notifyAdminEventAsync } from "./telegram.server";

export type GateResult =
  | { ok: true; ip: string }
  | { ok: false; ip: string; reason: "blocked" | "rate_limited"; retryAfter?: number };

/**
 * @param ns        bucket namespace (per endpoint)
 * @param max       allowed hits per window
 */
export async function adminIpGate(
  ns: string,
  max = 5,
  windowMs = 15 * 60 * 1000,
  blockMs = 60 * 60 * 1000,
): Promise<GateResult> {
  const ip = await getClientIP();

  if (isBlockedIP(ip)) {
    notifyAdminEventAsync(ip, "blocked", `IP in blocklist (${ns})`);
    return { ok: false, ip, reason: "blocked" };
  }

  const limit = rateLimit(`${ns}:${ip}`, max, windowMs, blockMs);
  if (!limit.allowed) {
    notifyAdminEventAsync(
      ip,
      "rate_limited",
      `${ns} — retry after ${limit.retryAfter ?? "?"}s`,
    );
    return { ok: false, ip, reason: "rate_limited", retryAfter: limit.retryAfter };
  }

  return { ok: true, ip };
}

export function adminIpGateReset(ns: string, ip: string) {
  rateLimitReset(`${ns}:${ip}`);
}
