// In-memory ring buffer of the most recent server-function errors.
// Not persistent — restarts wipe it. That's fine: it's a live debug aid
// for the health page, not an audit log (audit logs live in the DB).

export type ServerFnErrorEntry = {
  id: string;
  fnId: string | null;
  path: string;
  method: string;
  name: string;
  message: string;
  stack: string | null;
  at: string; // ISO
  durationMs: number;
};

const MAX = 50;
const buffer: ServerFnErrorEntry[] = [];

export function recordServerFnError(
  entry: Omit<ServerFnErrorEntry, "id" | "at"> & { at?: string },
): ServerFnErrorEntry {
  const full: ServerFnErrorEntry = {
    id: crypto.randomUUID(),
    at: entry.at ?? new Date().toISOString(),
    fnId: entry.fnId,
    path: entry.path,
    method: entry.method,
    name: entry.name,
    message: entry.message,
    stack: entry.stack,
    durationMs: entry.durationMs,
  };
  buffer.unshift(full);
  if (buffer.length > MAX) buffer.length = MAX;
  return full;
}

export function getRecentServerFnErrors(limit = 10): ServerFnErrorEntry[] {
  const n = Math.max(0, Math.min(limit, MAX));
  return buffer.slice(0, n);
}

export function clearServerFnErrors(): void {
  buffer.length = 0;
}
