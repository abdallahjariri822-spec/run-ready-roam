// Configurable page size for registration history reads.
// Override via VITE_HISTORY_PAGE_SIZE at build time.
// Keep the default modest so cards don't pull a huge tail on every mount.
const RAW = (import.meta.env?.VITE_HISTORY_PAGE_SIZE ?? "") as string | number | undefined;
const parsed = typeof RAW === "number" ? RAW : parseInt(String(RAW ?? ""), 10);
export const HISTORY_PAGE_SIZE: number =
  Number.isFinite(parsed) && parsed > 0 ? Math.min(parsed, 2000) : 100;

// Hard ceiling that matches the server-side zod max on limit.
export const HISTORY_MAX_LIMIT = 2000;

// Retry policy for transient history fetch failures.
// Override any of these at build time via VITE_HISTORY_RETRY_*.
function readNum(raw: unknown, fallback: number, min: number, max: number): number {
  const n = typeof raw === "number" ? raw : parseInt(String(raw ?? ""), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}
function readBool(raw: unknown, fallback: boolean): boolean {
  if (raw === undefined || raw === null || raw === "") return fallback;
  const s = String(raw).toLowerCase().trim();
  if (["1", "true", "yes", "on"].includes(s)) return true;
  if (["0", "false", "no", "off"].includes(s)) return false;
  return fallback;
}

const env = (import.meta.env ?? {}) as Record<string, string | number | undefined>;

export const HISTORY_RETRY_MAX_ATTEMPTS: number = readNum(
  env.VITE_HISTORY_RETRY_MAX_ATTEMPTS,
  3,
  1,
  10,
);
export const HISTORY_RETRY_BASE_MS: number = readNum(
  env.VITE_HISTORY_RETRY_BASE_MS,
  300,
  0,
  60_000,
);
export const HISTORY_RETRY_CAP_MS: number = readNum(
  env.VITE_HISTORY_RETRY_CAP_MS,
  2000,
  0,
  120_000,
);
export const HISTORY_RETRY_JITTER: boolean = readBool(env.VITE_HISTORY_RETRY_JITTER, true);
