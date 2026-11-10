// Lightweight realtime + fetch failure event store.
// Records connection status changes and fetch failures for the admin alerts panel.

const STORAGE_KEY = "admin-realtime-events";
const MAX_ENTRIES = 200;
const EVT = "admin-realtime-events-updated";

export type RtEventKind =
  | "realtime-connected"
  | "realtime-disconnected"
  | "realtime-error"
  | "fetch-failed"
  | "fetch-recovered";

export type RtEvent = {
  id: string;
  ts: number;
  kind: RtEventKind;
  scope: string; // e.g. "registrations", "channel:client-xyz"
  message: string;
};

function read(): RtEvent[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    return raw ? (JSON.parse(raw) as RtEvent[]) : [];
  } catch {
    return [];
  }
}

function write(list: RtEvent[]) {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(-MAX_ENTRIES)));
    window.dispatchEvent(new CustomEvent(EVT));
  } catch {
    /* quota */
  }
}

export function recordRtEvent(kind: RtEventKind, scope: string, message = "") {
  if (typeof window === "undefined") return;
  const list = read();
  const last = list[list.length - 1];
  // De-dup identical consecutive events within 5s to avoid spam
  if (last && last.kind === kind && last.scope === scope && Date.now() - last.ts < 5000) return;
  list.push({
    id: `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    ts: Date.now(),
    kind,
    scope,
    message,
  });
  write(list);
}

export function getRtEvents(): RtEvent[] {
  return read().slice().reverse();
}

export function clearRtEvents() {
  if (typeof window === "undefined") return;
  try {
    localStorage.removeItem(STORAGE_KEY);
    window.dispatchEvent(new CustomEvent(EVT));
  } catch {
    /* ignore */
  }
}

export function subscribeRtEvents(cb: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const handler = () => cb();
  window.addEventListener(EVT, handler);
  window.addEventListener("storage", handler);
  return () => {
    window.removeEventListener(EVT, handler);
    window.removeEventListener("storage", handler);
  };
}

/** Group events by kind, keeping first/last timestamps + count. */
export function groupRtEvents(events: RtEvent[]) {
  const map = new Map<
    string,
    { kind: RtEventKind; scope: string; count: number; firstTs: number; lastTs: number; message: string }
  >();
  for (const e of events) {
    const key = `${e.kind}|${e.scope}`;
    const cur = map.get(key);
    if (cur) {
      cur.count += 1;
      cur.firstTs = Math.min(cur.firstTs, e.ts);
      cur.lastTs = Math.max(cur.lastTs, e.ts);
      if (e.message) cur.message = e.message;
    } else {
      map.set(key, {
        kind: e.kind,
        scope: e.scope,
        count: 1,
        firstTs: e.ts,
        lastTs: e.ts,
        message: e.message,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.lastTs - a.lastTs);
}
