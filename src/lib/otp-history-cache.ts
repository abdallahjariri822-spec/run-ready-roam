// Small dedupe + TTL cache around listRegistrationHistoryFn so that
// multiple visible cards (CardsCodesTimeline + OtpHistory on the same
// registration) don't each fire their own identical server-fn requests.
// With 60 rendered cards this used to burst ~120 concurrent requests and
// hang the dashboard.
import { listRegistrationHistoryFn } from "@/lib/admin-history.functions";
import {
  HISTORY_RETRY_BASE_MS,
  HISTORY_RETRY_CAP_MS,
  HISTORY_RETRY_JITTER,
  HISTORY_RETRY_MAX_ATTEMPTS,
} from "@/lib/history-config";

type HistRow = {
  field_name: string | null;
  new_value: string | null;
  created_at: string | null;
};

type Params = {
  registrationId: string;
  registrationIds?: string[] | null;
  fields: string[];
  order: "asc" | "desc";
  limit: number;
  offset?: number;
};

const TTL_MS = 4000;

type Entry = { at: number; rows: HistRow[] };
const cache = new Map<string, Entry>();
const inflight = new Map<string, Promise<HistRow[]>>();

// Live counters for the dashboard debug bar.
export type FailureCode = "429" | "408" | "5xx" | "4xx" | "network" | "other";
type Stats = {
  hits: number;
  misses: number;
  coalesced: number;
  aborted: number;
  retries: number;
  failures: number;
  attempts: number;
  failuresByCode: Record<FailureCode, number>;
};
const stats: Stats = {
  hits: 0,
  misses: 0,
  coalesced: 0,
  aborted: 0,
  retries: 0,
  failures: 0,
  attempts: 0,
  failuresByCode: { "429": 0, "408": 0, "5xx": 0, "4xx": 0, network: 0, other: 0 },
};
const listeners = new Set<() => void>();
function emit() {
  for (const l of listeners) l();
}

export function subscribeOtpHistoryStats(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}
export function getOtpHistoryStats(): Stats {
  return stats;
}
export function resetOtpHistoryStats(): void {
  stats.hits = 0;
  stats.misses = 0;
  stats.coalesced = 0;
  stats.aborted = 0;
  stats.retries = 0;
  stats.failures = 0;
  stats.attempts = 0;
  stats.failuresByCode = { "429": 0, "408": 0, "5xx": 0, "4xx": 0, network: 0, other: 0 };
  emit();
}

function classifyError(e: unknown): FailureCode {
  if (!e || typeof e !== "object") return "other";
  const err = e as { name?: string; status?: number; message?: string };
  const status = typeof err.status === "number" ? err.status : undefined;
  if (status === 429) return "429";
  if (status === 408) return "408";
  if (status !== undefined && status >= 500 && status < 600) return "5xx";
  if (status !== undefined && status >= 400 && status < 500) return "4xx";
  const msg = (err.message || "").toLowerCase();
  if (
    msg.includes("network") ||
    msg.includes("fetch failed") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("econn")
  ) {
    return "network";
  }
  return "other";
}

// Retry policy is configured via history-config (VITE_HISTORY_RETRY_*).

function isTransientError(e: unknown): boolean {
  if (!e || typeof e !== "object") return false;
  const err = e as { name?: string; status?: number; message?: string };
  if (err.name === "AbortError") return false;
  const status = typeof err.status === "number" ? err.status : undefined;
  if (status !== undefined) {
    if (status === 408 || status === 425 || status === 429) return true;
    if (status >= 500 && status < 600) return true;
    return false;
  }
  const msg = (err.message || "").toLowerCase();
  return (
    msg.includes("network") ||
    msg.includes("fetch failed") ||
    msg.includes("timeout") ||
    msg.includes("timed out") ||
    msg.includes("econn") ||
    msg.includes("temporarily")
  );
}

function backoffDelay(attempt: number): number {
  const exp = Math.min(HISTORY_RETRY_CAP_MS, HISTORY_RETRY_BASE_MS * 2 ** (attempt - 1));
  return HISTORY_RETRY_JITTER ? Math.floor(Math.random() * exp) : exp;
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new AbortError());
      return;
    }
    const t = setTimeout(() => {
      if (signal) signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(new AbortError());
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

let reqSeq = 0;
function nextRequestId(p: Params): string {
  reqSeq = (reqSeq + 1) % 1_000_000;
  const shortReg = p.registrationId.slice(0, 8);
  return `hist_${shortReg}_${Date.now().toString(36)}_${reqSeq.toString(36)}`;
}

async function fetchWithRetry(p: Params, signal?: AbortSignal): Promise<HistRow[]> {
  let lastErr: unknown;
  const reqId = nextRequestId(p);
  for (let attempt = 1; attempt <= HISTORY_RETRY_MAX_ATTEMPTS; attempt += 1) {
    if (signal?.aborted) throw new AbortError();
    stats.attempts += 1;
    emit();
    try {
      return (await listRegistrationHistoryFn({
        data: {
          registrationId: p.registrationId,
          registrationIds: p.registrationIds ?? undefined,
          fields: p.fields,
          order: p.order,
          limit: p.limit,
          offset: p.offset && p.offset > 0 ? p.offset : undefined,
        },
        signal,
      } as Parameters<typeof listRegistrationHistoryFn>[0])) as HistRow[];
    } catch (e) {
      if (isAbortError(e) || signal?.aborted) throw new AbortError();
      lastErr = e;
      const code = classifyError(e);
      stats.failuresByCode[code] += 1;
      const status = (e as { status?: number })?.status;
      const message = (e as { message?: string })?.message;
      if (attempt >= HISTORY_RETRY_MAX_ATTEMPTS || !isTransientError(e)) {
        emit();
        // eslint-disable-next-line no-console
        console.error(
          `[otp-history] ${reqId} FAILED after ${attempt}/${HISTORY_RETRY_MAX_ATTEMPTS}`,
          { code, status, message, params: { registrationId: p.registrationId, fields: p.fields, order: p.order, limit: p.limit, offset: p.offset ?? 0 } },
        );
        break;
      }
      stats.retries += 1;
      emit();
      const delay = backoffDelay(attempt);
      // eslint-disable-next-line no-console
      console.warn(
        `[otp-history] ${reqId} retry ${attempt}/${HISTORY_RETRY_MAX_ATTEMPTS - 1} in ${delay}ms`,
        { code, status, message },
      );
      try {
        await abortableSleep(delay, signal);
      } catch {
        throw new AbortError();
      }
    }
  }
  stats.failures += 1;
  emit();
  throw lastErr;
}


function keyOf(p: Params): string {
  const sibs = (p.registrationIds ?? []).slice().sort().join(",");
  const fields = p.fields.slice().sort().join(",");
  return `${p.registrationId}|${sibs}|${fields}|${p.order}|${p.limit}|${p.offset ?? 0}`;
}

class AbortError extends Error {
  override name = "AbortError";
  constructor() {
    super("aborted");
  }
}

export function isAbortError(e: unknown): boolean {
  return !!e && typeof e === "object" && (e as { name?: string }).name === "AbortError";
}

function withAbort<T>(promise: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return promise;
  if (signal.aborted) {
    stats.aborted += 1;
    emit();
    return Promise.reject(new AbortError());
  }
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => {
      stats.aborted += 1;
      emit();
      reject(new AbortError());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}

export async function fetchOtpHistoryCached(p: Params, signal?: AbortSignal): Promise<HistRow[]> {
  const key = keyOf(p);
  const now = Date.now();
  const hit = cache.get(key);
  if (hit && now - hit.at < TTL_MS) {
    stats.hits += 1;
    emit();
    return hit.rows;
  }
  const existing = inflight.get(key);
  if (existing) {
    stats.coalesced += 1;
    emit();
    return withAbort(existing, signal);
  }
  stats.misses += 1;
  emit();
  // Do not tie the shared request to a component's lifecycle. Dashboard cards
  // are virtualized and can unmount/remount while scrolling or when Realtime
  // updates arrive. Aborting the underlying request here made the next mount
  // coalesce onto an already-aborted promise, leaving card/OTP information
  // incomplete. `withAbort` still lets each caller stop waiting independently;
  // the shared fetch finishes and warms the short-lived cache for the remount.
  const promise = (async () => {
    try {
      const rows = await fetchWithRetry(p);
      cache.set(key, { at: Date.now(), rows });
      return rows;
    } finally {
      inflight.delete(key);
    }
  })();
  inflight.set(key, promise);
  return withAbort(promise, signal);
}

export function invalidateOtpHistoryFor(registrationId: string): void {
  for (const k of Array.from(cache.keys())) {
    if (k.startsWith(`${registrationId}|`)) cache.delete(k);
  }
}

export function clearOtpHistoryCache(registrationId?: string): void {
  if (registrationId) {
    invalidateOtpHistoryFor(registrationId);
    return;
  }
  cache.clear();
}
