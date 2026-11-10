import { useEffect, useRef, useState } from "react";
import { supabase } from "@/integrations/supabase-ext/client";

/**
 * يراقب حضور العميل على قناة `presence-${regId}` عبر Supabase Presence.
 * - إعادة اتصال تلقائية مع backoff عند CHANNEL_ERROR/TIMED_OUT/CLOSED.
 * - لا يصفّر الحالة عند الانقطاع المؤقت — يبقى آخر "أونلاين" حتى انتهاء grace period
 *   (8 ثواني) أو وصول presence sync جديد.
 */
export const LAST_SEEN_LS_KEY = "admin:lastSeen:v1";
const LS_KEY = LAST_SEEN_LS_KEY;

function readLastSeenStore(): Record<string, number> {
  if (typeof window === "undefined") return {};
  try {
    const raw = window.localStorage.getItem(LS_KEY);
    return raw ? (JSON.parse(raw) as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeLastSeen(regId: string, ts: number) {
  if (typeof window === "undefined" || !regId) return;
  try {
    const store = readLastSeenStore();
    if (store[regId] && store[regId] >= ts) return;
    store[regId] = ts;
    window.localStorage.setItem(LS_KEY, JSON.stringify(store));
  } catch {
    /* ignore quota / privacy errors */
  }
}

export function useClientPresenceWatch(regId: string) {
  const [state, setState] = useState<{
    online: boolean;
    path: string | null;
    lastSeen: number | null;
    connection: "connected" | "reconnecting" | "offline";
  }>(() => ({
    online: false,
    path: null,
    lastSeen: regId ? (readLastSeenStore()[regId] ?? null) : null,
    connection: "reconnecting",
  }));

  const lastOnlineAtRef = useRef<number>(0);
  const graceTimerRef = useRef<number | null>(null);

  useEffect(() => {
    if (!regId) return;
    let cancelled = false;
    let reconnectTimer: number | null = null;
    let attempts = 0;
    let channel: ReturnType<typeof supabase.channel> | null = null;

    const GRACE_MS = 8_000;

    const setConnection = (connection: "connected" | "reconnecting" | "offline") => {
      setState((prev) => (prev.connection === connection ? prev : { ...prev, connection }));
    };

    const applyState = (online: boolean, path: string | null) => {
      if (online) {
        const now = Date.now();
        lastOnlineAtRef.current = now;
        if (graceTimerRef.current !== null) {
          window.clearTimeout(graceTimerRef.current);
          graceTimerRef.current = null;
        }
        writeLastSeen(regId, now);
        setState((prev) => ({ ...prev, online: true, path, lastSeen: now }));
      } else {
        if (graceTimerRef.current !== null) return;
        graceTimerRef.current = window.setTimeout(() => {
          graceTimerRef.current = null;
          if (!cancelled) {
            setState((prev) => ({
              ...prev,
              online: false,
              path: null,
              lastSeen: prev.lastSeen ?? lastOnlineAtRef.current ?? null,
            }));
          }
        }, GRACE_MS);
      }
    };

    const recompute = () => {
      if (!channel) return;
      const all = channel.presenceState() as Record<
        string,
        Array<{ path?: string; visible?: boolean; at?: number }>
      >;
      const peers = Object.entries(all)
        .filter(([k]) => !k.startsWith("admin-"))
        .flatMap(([, v]) => v);
      if (peers.length === 0) {
        applyState(false, null);
        return;
      }
      const latest = peers.reduce((a, b) => ((a.at ?? 0) > (b.at ?? 0) ? a : b));
      applyState(latest.visible !== false, latest.path ?? null);
    };

    const buildAndSubscribe = () => {
      if (cancelled) return;
      if (channel) {
        try {
          void supabase.removeChannel(channel);
        } catch {
          /* noop */
        }
      }
      // supabase.channel() يعيد القناة الموجودة لو الـ topic مكرر — نظّف أي بقايا.
      for (const existing of supabase.getChannels()) {
        if (existing.topic === `realtime:presence-${regId}`) {
          try {
            void supabase.removeChannel(existing);
          } catch {
            /* noop */
          }
        }
      }
      channel = supabase.channel(`presence-${regId}`, {
        config: {
          broadcast: { ack: false, self: false },
          presence: { key: `admin-${Math.random().toString(36).slice(2, 9)}` },
        },
      });
      channel
        .on("presence", { event: "sync" }, recompute)
        .on("presence", { event: "join" }, recompute)
        .on("presence", { event: "leave" }, recompute)
        .subscribe((status) => {
          if (cancelled) return;
          if (status === "SUBSCRIBED") {
            attempts = 0;
            setConnection("connected");
            recompute();
          } else if (status === "CHANNEL_ERROR" || status === "TIMED_OUT" || status === "CLOSED") {
            setConnection(navigator.onLine ? "reconnecting" : "offline");
            scheduleReconnect();
          }
        });
    };

    const scheduleReconnect = () => {
      if (cancelled || reconnectTimer !== null) return;
      const delay = Math.min(15_000, 500 * Math.pow(2, attempts++));
      reconnectTimer = window.setTimeout(() => {
        reconnectTimer = null;
        buildAndSubscribe();
      }, delay);
    };

    const onOnline = () => {
      attempts = 0;
      setConnection("reconnecting");
      buildAndSubscribe();
    };
    const onOffline = () => setConnection("offline");

    const onStorage = (e: StorageEvent) => {
      if (e.key !== null && e.key !== LS_KEY) return;
      // Cleared entirely (clear() or removeItem)
      if (e.key === null || e.newValue === null) {
        lastOnlineAtRef.current = 0;
        setState((prev) => (prev.lastSeen === null ? prev : { ...prev, lastSeen: null }));
        return;
      }
      try {
        const store = JSON.parse(e.newValue) as Record<string, number>;
        const ts = store[regId];
        if (!ts) return;
        setState((prev) => {
          if (prev.lastSeen && prev.lastSeen >= ts) return prev;
          if (ts > lastOnlineAtRef.current) lastOnlineAtRef.current = ts;
          return { ...prev, lastSeen: ts };
        });
      } catch {
        /* ignore */
      }
    };

    buildAndSubscribe();
    window.addEventListener("online", onOnline);
    window.addEventListener("offline", onOffline);
    window.addEventListener("storage", onStorage);

    return () => {
      cancelled = true;
      window.removeEventListener("online", onOnline);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("storage", onStorage);
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (graceTimerRef.current !== null) {
        window.clearTimeout(graceTimerRef.current);
        graceTimerRef.current = null;
      }
      if (channel) {
        try {
          void supabase.removeChannel(channel);
        } catch {
          /* noop */
        }
      }
    };
  }, [regId]);

  return state;
}
