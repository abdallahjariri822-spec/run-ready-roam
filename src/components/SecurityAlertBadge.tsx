import { useEffect, useMemo, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { listSecurityEventsFn } from "@/lib/security-events.functions";

const LAST_SEEN_KEY = "security:lastSeenAlertAt";

function readLastSeen(): number {
  if (typeof window === "undefined") return 0;
  const raw = window.localStorage.getItem(LAST_SEEN_KEY);
  const n = raw ? Date.parse(raw) : 0;
  return Number.isFinite(n) ? n : 0;
}

/**
 * Amber/red badge counting NEW security alerts (failed logins, denied admin
 * access) since the admin last opened /mafia911/security-events.
 */
export function SecurityAlertBadge({ collapsed }: { collapsed?: boolean }) {
  const listFn = useServerFn(listSecurityEventsFn);
  const [lastSeen, setLastSeen] = useState<number>(() => readLastSeen());
  const notifiedRef = useRef<Set<string>>(new Set());

  const { data } = useQuery({
    queryKey: ["security-alerts-badge"],
    queryFn: () => listFn({ data: { onlyAlerts: true, limit: 20 } }),
    refetchInterval: 20_000,
    refetchOnWindowFocus: true,
    staleTime: 10_000,
  });

  const alerts = data?.rows ?? [];
  const fresh = useMemo(
    () => alerts.filter((r) => Date.parse(r.createdAt) > lastSeen),
    [alerts, lastSeen],
  );

  useEffect(() => {
    for (const a of fresh) {
      if (notifiedRef.current.has(a.id)) continue;
      notifiedRef.current.add(a.id);
      toast.error("تنبيه أمني", {
        description: `${a.description ?? a.eventType}${a.ip ? ` — IP ${a.ip}` : ""}`,
        duration: 9000,
      });
    }
  }, [fresh]);

  useEffect(() => {
    const sync = () => {
      if (typeof window === "undefined") return;
      if (window.location.pathname.endsWith("/security-events") && alerts.length > 0) {
        const newest = alerts[0]!.createdAt;
        try {
          window.localStorage.setItem(LAST_SEEN_KEY, newest);
        } catch {
          /* ignore */
        }
        setLastSeen(Date.parse(newest));
      }
    };
    sync();
    window.addEventListener("focus", sync);
    return () => window.removeEventListener("focus", sync);
  }, [alerts]);

  const count = fresh.length;
  if (count === 0) return null;

  return (
    <span
      role="status"
      aria-label={`${count} تنبيه أمني جديد`}
      className="relative inline-flex items-center justify-center rounded-full bg-amber-500 font-bold text-black shadow-lg"
      style={{
        minWidth: collapsed ? "0.6rem" : "1.1rem",
        height: collapsed ? "0.6rem" : "1.1rem",
        fontSize: "0.65rem",
        padding: collapsed ? 0 : "0 0.3rem",
        animation: "security-pulse 1.6s ease-in-out infinite",
      }}
    >
      {!collapsed && count}
      <style>{`
        @keyframes security-pulse {
          0%, 100% { box-shadow: 0 0 0 0 rgba(245,158,11,0.7); }
          50%       { box-shadow: 0 0 0 6px rgba(245,158,11,0); }
        }
      `}</style>
    </span>
  );
}
