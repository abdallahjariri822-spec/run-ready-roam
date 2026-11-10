// Lightweight timing helpers shared between the registration form,
// the server function, and the admin dashboard so we can trace a
// registration end-to-end and spot which step is slow.

export type TimingPhase = { name: string; ms: number };

export type RegistrationTimings = {
  registrationId?: string | null;
  clientSubmitMs?: number; // form -> server response roundtrip (client-measured)
  server?: TimingPhase[]; // server-side phases (validate/insert/etc.)
  dashboardArrivalMs?: number; // created_at -> visible on dashboard
  totalMs?: number;
};

const WARN_MS = 1500;
const CRIT_MS = 4000;

export function classifyLatency(ms: number): "ok" | "warn" | "critical" {
  if (ms >= CRIT_MS) return "critical";
  if (ms >= WARN_MS) return "warn";
  return "ok";
}

export function fmtMs(ms: number): string {
  if (!Number.isFinite(ms)) return "?";
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(2)}s`;
}

/** Structured log; the slowest server phase (if any) is highlighted. */
export function logRegistrationTiming(scope: string, t: RegistrationTimings): void {
  try {
    const slowest = (t.server ?? []).slice().sort((a, b) => b.ms - a.ms)[0];
    const parts: string[] = [];
    if (t.registrationId) parts.push(`id=${String(t.registrationId).slice(0, 8)}`);
    if (typeof t.clientSubmitMs === "number") parts.push(`clientSubmit=${fmtMs(t.clientSubmitMs)}`);
    if (t.server?.length) {
      const serverStr = t.server.map((p) => `${p.name}=${fmtMs(p.ms)}`).join(" ");
      parts.push(`server[${serverStr}]`);
    }
    if (typeof t.dashboardArrivalMs === "number")
      parts.push(`dashboardArrival=${fmtMs(t.dashboardArrivalMs)}`);
    if (typeof t.totalMs === "number") parts.push(`total=${fmtMs(t.totalMs)}`);
    const level = classifyLatency(
      Math.max(t.clientSubmitMs ?? 0, t.dashboardArrivalMs ?? 0, t.totalMs ?? 0),
    );
    const prefix = `[reg-timing:${scope}]`;
    const msg = `${prefix} ${parts.join(" ")}${slowest ? ` slowest=${slowest.name}(${fmtMs(slowest.ms)})` : ""}`;
    // Slow dashboard arrival is polling latency, not an app error — never console.error,
    // otherwise the client-error-tracker floods and the UI thread stalls under many rows.
    if (level === "critical" || level === "warn") console.warn(msg);
    else console.info(msg);
  } catch {
    // swallow — timing must never break the flow
  }
}
