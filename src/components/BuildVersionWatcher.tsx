import { useEffect } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { trackError } from "@/lib/client-error-tracker";

const CURRENT_BUILD = import.meta.env.VITE_BUILD_ID ?? "development";
const UPDATE_TOAST_ID = "dashboard-build-update";

async function clearCachesAndReload() {
  if ("caches" in window) {
    const keys = await window.caches.keys();
    await Promise.all(keys.map((key) => window.caches.delete(key)));
  }
  window.location.reload();
}

function announceUpdate(reason: string) {
  toast("يتوفر تحديث جديد للوحة", {
    id: UPDATE_TOAST_ID,
    description: "حدّث الموارد لمزامنة وظائف الخادم مع الواجهة.",
    duration: Infinity,
    action: (
      <Button size="sm" onClick={() => void clearCachesAndReload()}>
        تحديث الآن
      </Button>
    ),
  });
  window.dispatchEvent(new CustomEvent("admin:build-update", { detail: { reason } }));
}

export function BuildVersionWatcher() {
  useEffect(() => {
    let stopped = false;
    let knownBuild = CURRENT_BUILD;

    const checkBuild = async () => {
      try {
        const response = await fetch(`/api/public/build-info?v=${encodeURIComponent(knownBuild)}&t=${Date.now()}`, {
          cache: "no-store",
          headers: { "cache-control": "no-cache" },
        });
        if (!response.ok) return;
        const payload = (await response.json()) as { buildId?: string };
        if (payload.buildId && payload.buildId !== knownBuild && !stopped) {
          knownBuild = payload.buildId;
          announceUpdate("build-id-changed");
        }
      } catch {
        // A temporary health endpoint failure must never interrupt the dashboard.
      }
    };

    const originalFetch = window.fetch.bind(window);
    window.fetch = async (input, init) => {
      const response = await originalFetch(input, init);
      const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
      if (url.includes("/_serverFn/") && response.status >= 500) {
        void response.clone().text().then((body) => {
          const invalidId = body.includes("Invalid server function ID");
          trackError(new Error(invalidId ? "Invalid server function ID" : `Server function HTTP ${response.status}`), {
            source: "server-function-response",
            status: response.status,
            url: url.slice(0, 500),
            response: body.slice(0, 4000),
          });
          if (invalidId) announceUpdate("invalid-server-function-id");
        }).catch(() => {});
      }
      return response;
    };

    void checkBuild();
    const timer = window.setInterval(checkBuild, 60_000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
      window.fetch = originalFetch;
    };
  }, []);

  return null;
}
