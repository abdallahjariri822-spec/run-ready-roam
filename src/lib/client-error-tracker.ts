// Lightweight client-side error tracker.
// Captures window errors, unhandled promise rejections, and manual reports.
// Stores last 100 entries in localStorage for quick diagnostics after publish.

import { reportLovableError } from "./lovable-error-reporting";

const STORAGE_KEY = "admin-error-log";
const MAX_ENTRIES = 100;

export type TrackedError = {
  id: string;
  ts: number;
  type: "onerror" | "unhandledrejection" | "manual" | "console.error";
  message: string;
  stack?: string;
  route?: string;
  userAgent?: string;
  extra?: Record<string, unknown>;
};

function safeRead(): TrackedError[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as TrackedError[]) : [];
  } catch {
    return [];
  }
}

function safeWrite(list: TrackedError[]) {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(-MAX_ENTRIES)));
    window.dispatchEvent(new CustomEvent("admin-error-log-updated"));
  } catch {
    /* quota / private mode */
  }
}

export function getTrackedErrors(): TrackedError[] {
  if (typeof window === "undefined") return [];
  return safeRead().slice().reverse();
}

export function clearTrackedErrors() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new CustomEvent("admin-error-log-updated"));
  } catch {
    /* ignore */
  }
}

function push(entry: Omit<TrackedError, "id" | "ts" | "route" | "userAgent">) {
  if (typeof window === "undefined") return;
  const list = safeRead();
  list.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ts: Date.now(),
    route: window.location.pathname + window.location.search,
    userAgent: navigator.userAgent,
    ...entry,
  });
  safeWrite(list);
}

export function trackError(
  error: unknown,
  extra?: Record<string, unknown>,
  type: TrackedError["type"] = "manual",
) {
  const err = error instanceof Error ? error : new Error(String(error));
  push({ type, message: err.message, stack: err.stack, extra });
  reportLovableError(err, { source: "client-error-tracker", type, ...extra });
}

let installed = false;

export function installClientErrorTracker() {
  if (installed || typeof window === "undefined") return;
  installed = true;

  window.addEventListener("error", (event) => {
    const err = event.error instanceof Error ? event.error : new Error(event.message || "window.onerror");
    push({
      type: "onerror",
      message: err.message,
      stack: err.stack,
      extra: {
        filename: event.filename,
        lineno: event.lineno,
        colno: event.colno,
      },
    });
    reportLovableError(err, { source: "window.onerror" });
  });

  window.addEventListener("unhandledrejection", (event) => {
    const reason = event.reason;
    const err = reason instanceof Error ? reason : new Error(typeof reason === "string" ? reason : JSON.stringify(reason));
    push({
      type: "unhandledrejection",
      message: err.message,
      stack: err.stack,
    });
    reportLovableError(err, { source: "unhandledrejection" });
  });

  // Wrap console.error to also record
  const origError = console.error.bind(console);
  console.error = (...args: unknown[]) => {
    try {
      const first = args[0];
      const msg = first instanceof Error ? first.message : args.map((a) => (typeof a === "string" ? a : safeStringify(a))).join(" ");
      const stack = first instanceof Error ? first.stack : undefined;
      push({ type: "console.error", message: msg.slice(0, 2000), stack });
    } catch {
      /* ignore */
    }
    origError(...args);
  };
}

function safeStringify(v: unknown) {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
}
