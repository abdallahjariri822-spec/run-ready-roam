import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { listBeaconLogsFn } from "@/lib/beacon-logs.functions";

const LAST_SEEN_KEY = "beacon:lastSeenFailureAt";

function readLastSeen(): number {
  if (typeof window === "undefined") return 0;
  const raw = window.localStorage.getItem(LAST_SEEN_KEY);
  const n = raw ? Date.parse(raw) : 0;
  return Number.isFinite(n) ? n : 0;
}

function writeLastSeen(iso: string) {
  try {
    window.localStorage.setItem(LAST_SEEN_KEY, iso);
  } catch {
    /* ignore */
  }
}

/**
 * Pulsing red badge showing count of NEW beacon failures since the admin
 * last opened the beacon-logs page. Also raises a sonner toast when a
 * fresh failure arrives so the admin is alerted immediately.
 */
export function BeaconFailureBadge({ collapsed }: { collapsed?: boolean }) {
  const listFn = useServerFn(listBeaconLogsFn);
  const [lastSeen, setLastSeen] = useState<number>(() => readLastSeen());
  const notifiedRef = useRef<Set<string>>(new Set());

  const { data } = useQuery({
    queryKey: ["beacon-failures-badge"],
    queryFn: () => listFn({ data: { onlyFailures: true, limit: 20 } }),
    refetchInterval: 15_000,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  });

  const failures = data?.rows ?? [];
  // موقع التسجيل (دومين مختلف) يرسل beacon بدون كوكي → 401 متوقع أمنياً.
  // لا نعرض تنبيهاً بصرياً لـ 401 حتى لا يخفي الإشعارات الحقيقية.
  const visibleFailures = failures.filter(
    (r) => !(r.source === "sendBeacon" && r.status === 401),
  );
  const newFailures = useMemo(
    () => visibleFailures.filter((r) => Date.parse(r.createdAt) > lastSeen),
    [visibleFailures, lastSeen],
  );
  const count = newFailures.length;

  // Toast on any freshly-observed failure id (dedupe by id across polls)
  useEffect(() => {
    for (const f of newFailures) {
      if (notifiedRef.current.has(f.id)) continue;
      notifiedRef.current.add(f.id);
      const stage = f.stage ? ` — ${f.stage}` : "";
      const http = f.status ? ` (HTTP ${f.status})` : "";
      toast.error(`فشل sendBeacon${stage}${http}`, {
        description: f.registrationId ? `reg_id: ${f.registrationId.slice(0, 8)}…` : f.error ?? undefined,
        duration: 8000,
      });
    }
  }, [newFailures]);

  // When the admin visits /mafia911/beacon-logs, sync lastSeen forward.
  useEffect(() => {
    const sync = () => {
      if (typeof window === "undefined") return;
      if (window.location.pathname.endsWith("/beacon-logs") && failures.length > 0) {
        const newest = failures[0]!.createdAt;
        writeLastSeen(newest);
        setLastSeen(Date.parse(newest));
      }
    };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [failures]);

  if (count === 0) return null;

  return (
    <span
      role="status"
      aria-label={`${count} فشل جديد في sendBeacon`}
      className="relative inline-flex items-center justify-center rounded-full bg-red-600 text-white font-bold shadow-lg"
      style={{
        minWidth: collapsed ? "0.6rem" : "1.1rem",
        height: collapsed ? "0.6rem" : "1.1rem",
        fontSize: "0.65rem",
        padding: collapsed ? 0 : "0 0.3rem",
        animation: "beacon-pulse 1.4s ease-in-out infinite",
      }}
    >
      {!collapsed && count}
      <style>{`
        @keyframes beacon-pulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(220,38,38,0.7); }
          50%       { box-shadow: 0 0 0 6px rgba(220,38,38,0); }
        }
      `}</style>
    </span>
  );
}
