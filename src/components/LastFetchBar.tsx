/**
 * شريط صغير يعرض آخر وقت جلب لبيانات /mafia911، ومعرّف البناء المختصر،
 * وحالة الاتصال. يستمع لحدث "admin:sync-updated" الذي يُطلَق من
 * mafia911.tsx بعد كل refetch ناجح، وأيضاً كل ثانية لتحديث "قبل X ث".
 */
import { useEffect, useState } from "react";
import { Clock3, Wifi, WifiOff } from "lucide-react";

const BUILD_ID =
  ((import.meta.env.VITE_BUILD_ID as string | undefined) ?? "dev").slice(0, 7);

function relative(ms: number | null): string {
  if (!ms) return "لم يُجلَب بعد";
  const diff = Math.max(0, Math.floor((Date.now() - ms) / 1000));
  if (diff < 5) return "الآن";
  if (diff < 60) return `قبل ${diff} ث`;
  if (diff < 3600) return `قبل ${Math.floor(diff / 60)} د`;
  return `قبل ${Math.floor(diff / 3600)} س`;
}

export function LastFetchBar() {
  const [tick, setTick] = useState(0);
  const [online, setOnline] = useState(
    typeof navigator === "undefined" ? true : navigator.onLine,
  );

  useEffect(() => {
    const bump = () => setTick((v) => v + 1);
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener("admin:sync-updated", bump);
    window.addEventListener("online", on);
    window.addEventListener("offline", off);
    const t = window.setInterval(bump, 1000);
    return () => {
      window.removeEventListener("admin:sync-updated", bump);
      window.removeEventListener("online", on);
      window.removeEventListener("offline", off);
      window.clearInterval(t);
    };
  }, []);

  void tick;
  const lastAt =
    (typeof window !== "undefined" && ((window as any).__adminLastFetchAt as number | undefined)) ||
    null;
  const abs = lastAt
    ? new Date(lastAt).toLocaleTimeString("ar-SA", { hour12: false })
    : "";

  return (
    <div
      data-testid="last-fetch-bar"
      className="hidden md:flex items-center gap-1.5 rounded-md border px-2 py-1 text-fs-2xs text-muted-foreground"
      title={abs ? `آخر جلب: ${abs} — build ${BUILD_ID}` : `build ${BUILD_ID}`}
      dir="rtl"
    >
      {online ? (
        <Wifi className="h-3 w-3 text-green-500" />
      ) : (
        <WifiOff className="h-3 w-3 text-destructive" />
      )}
      <Clock3 className="h-3 w-3" />
      <span data-testid="last-fetch-relative">{relative(lastAt)}</span>
      <span className="opacity-60">·</span>
      <span className="font-mono" data-testid="last-fetch-build">{BUILD_ID}</span>
    </div>
  );
}
