/**
 * Web Vitals + custom performance measurements for the admin dashboard.
 * Logs to the console with a stable prefix so entries are easy to grep.
 * Safe on the server (no-op when window is undefined).
 */

type Rating = "good" | "needs-improvement" | "poor";

type PerfEntry = {
  name: string;
  value: number;
  rating?: Rating;
  meta?: Record<string, unknown>;
  at: number;
};

const PREFIX = "[perf]";

const RECENT: PerfEntry[] = [];
const MAX_RECENT = 100;

type Listener = (name: string, value: number, rating?: Rating) => void;
const LISTENERS = new Set<Listener>();

function record(entry: PerfEntry) {
  RECENT.push(entry);
  if (RECENT.length > MAX_RECENT) RECENT.shift();
  if (typeof window !== "undefined") {
    (window as any).__adminPerf = RECENT;
  }
  // eslint-disable-next-line no-console
  console.info(
    `${PREFIX} ${entry.name}=${entry.value.toFixed(1)}ms${
      entry.rating ? ` (${entry.rating})` : ""
    }`,
    entry.meta ?? "",
  );
  LISTENERS.forEach((l) => {
    try { l(entry.name, entry.value, entry.rating); } catch {}
  });
}

let webVitalsStarted = false;

/** Initialize web-vitals reporting once per page load. */
export function startWebVitalsReporting(): void {
  if (webVitalsStarted || typeof window === "undefined") return;
  webVitalsStarted = true;
  import("web-vitals")
    .then(({ onCLS, onFCP, onINP, onLCP, onTTFB }) => {
      const report = (metric: {
        name: string;
        value: number;
        rating?: Rating;
        id?: string;
      }) => {
        record({
          name: metric.name,
          value: metric.value,
          rating: metric.rating,
          meta: { id: metric.id },
          at: Date.now(),
        });
      };
      onCLS(report);
      onFCP(report);
      onINP(report);
      onLCP(report);
      onTTFB(report);
    })
    .catch((err) => {
      // eslint-disable-next-line no-console
      console.warn(`${PREFIX} failed to load web-vitals`, err);
    });
}

/** Start a manual measurement. Returns a stop function that records the delta. */
export function perfMark(name: string, meta?: Record<string, unknown>): () => number {
  const start =
    typeof performance !== "undefined" ? performance.now() : Date.now();
  return () => {
    const end =
      typeof performance !== "undefined" ? performance.now() : Date.now();
    const value = end - start;
    record({ name, value, meta, at: Date.now() });
    return value;
  };
}

/** Read the recent perf entries (useful for a diagnostics UI). */
export function getRecentPerfEntries(): PerfEntry[] {
  return RECENT.slice();
}

export type VitalsSnapshot = {
  LCP?: { value: number; rating?: Rating };
  CLS?: { value: number; rating?: Rating };
  INP?: { value: number; rating?: Rating };
  FCP?: { value: number; rating?: Rating };
  TTFB?: { value: number; rating?: Rating };
};

/** Subscribe to raw web-vitals updates. Ensures reporting is started. */
export function subscribeWebVitals(fn: Listener): () => void {
  startWebVitalsReporting();
  LISTENERS.add(fn);
  return () => LISTENERS.delete(fn);
}

export function collectVitals(): VitalsSnapshot {
  const snap: VitalsSnapshot = {};
  for (const e of RECENT) {
    if (["LCP", "CLS", "INP", "FCP", "TTFB"].includes(e.name)) {
      (snap as any)[e.name] = { value: e.value, rating: e.rating };
    }
  }
  return snap;
}
