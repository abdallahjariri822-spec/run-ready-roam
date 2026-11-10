// Captures the most recent unhandled error so the server entry can surface it
// after h3 swallows the throw into a generic 500 response.

let lastError: unknown = undefined;

function record(error: unknown) {
  lastError = error;
}

// Best-effort: capture unhandled promise rejections and uncaught exceptions.
try {
  if (typeof globalThis !== "undefined") {
    // Web/Worker style
    (globalThis as { addEventListener?: (t: string, l: (e: Event) => void) => void }).addEventListener?.(
      "unhandledrejection",
      (event: Event) => {
        const reason = (event as unknown as { reason?: unknown }).reason;
        record(reason ?? new Error("unhandledrejection"));
      },
    );
    (globalThis as { addEventListener?: (t: string, l: (e: Event) => void) => void }).addEventListener?.(
      "error",
      (event: Event) => {
        const error = (event as unknown as { error?: unknown }).error;
        record(error ?? new Error("error"));
      },
    );
  }
} catch {
  // ignore — best effort
}

export function captureError(error: unknown): void {
  record(error);
}

export function consumeLastCapturedError(): unknown {
  const value = lastError;
  lastError = undefined;
  return value;
}
