// Stealth-mode helpers: suppress logging + Telegram for legitimate admin traffic.
// Two signals mark a request as "stealth":
//   1. Query param ?stealth=<ADMIN_STEALTH_CODE> (constant-time compared).
//   2. Client IP matches ADMIN_VPN_IP (comma-separated list allowed).
// Both secrets live in env only; never hardcoded.

function ctEq(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  let diff = ea.length === eb.length ? 0 : 1;
  const n = Math.max(ea.length, eb.length);
  for (let i = 0; i < n; i++) diff |= (ea[i] ?? 0) ^ (eb[i] ?? 0);
  return diff === 0;
}

function vpnIps(): string[] {
  const raw = (process.env["ADMIN_VPN_IP"] ?? "").trim();
  if (!raw) return [];
  return raw
    .split(/[\s,]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Server-side stealth check. Never throws. */
export async function isStealthRequest(code?: string | null): Promise<boolean> {
  // 1) Query-param code (only if a code is configured).
  const expected = (process.env["ADMIN_STEALTH_CODE"] ?? "").trim();
  if (expected && code && ctEq(code.trim(), expected)) return true;

  // 2) IP allow-list.
  const allow = vpnIps();
  if (allow.length > 0) {
    try {
      const { getClientIP } = await import("./ip-guard.server");
      const ip = (await getClientIP()) ?? "";
      if (ip && allow.includes(ip)) return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}
