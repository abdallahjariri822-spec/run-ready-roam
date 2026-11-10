import { useEffect } from "react";
import { supabase } from "@/integrations/supabase-ext/client";
import { captureVisitorMetaFn, markVisitorRegisteredFn } from "@/lib/visitor-meta.functions";
import { heartbeatVisitorFn } from "@/lib/visitor-heartbeat.functions";

const SESSION_KEY = "visitor_session_id";

function getOrCreateSessionId(): string {
  if (typeof window === "undefined") return "";
  let id = localStorage.getItem(SESSION_KEY);
  if (!id) {
    id = `${Date.now()}-${Math.random().toString(36).slice(2, 11)}`;
    localStorage.setItem(SESSION_KEY, id);
  }
  return id;
}

export function useVisitorTracking(currentPage: string) {
  useEffect(() => {
    if (typeof window === "undefined") return;
    const sessionId = getOrCreateSessionId();
    if (!sessionId) return;

    let cancelled = false;

    const init = async () => {
      if (cancelled) return;

      const now = new Date().toISOString();
      const sessionPayload = {
        session_id: sessionId,
        user_agent: navigator.userAgent,
        referrer: document.referrer || null,
        current_page: currentPage,
        last_seen: now,
      };

      // Anon INSERT is still allowed for brand-new visitor rows. Updates go
      // through the server function (admin client) so anon UPDATE can stay off.
      const { error: insertError } = await supabase
        .from("visitor_sessions")
        .insert(sessionPayload);
      if (insertError) {
        await heartbeatVisitorFn({ data: { sessionId, currentPage } });
      }

      // Insert page view (anon INSERT only policy)
      await supabase.from("visitor_page_views").insert({
        session_id: sessionId,
        page_path: currentPage,
      });

      const isAdminPage = /\/(k3p8t5w|q7v2m9x|admin|dashboard)/i.test(currentPage);
      if (!isAdminPage) {
        try {
          await captureVisitorMetaFn({ data: { sessionId, currentPage } });
        } catch {
          /* noop */
        }
      }
    };

    init();

    const beat = () => {
      void heartbeatVisitorFn({ data: { sessionId, currentPage } }).catch(() => {});
    };

    const heartbeat = setInterval(() => {
      if (document.visibilityState === "visible") beat();
    }, 10_000);

    const onVisible = () => {
      if (document.visibilityState === "visible") beat();
    };
    const onFocus = () => beat();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("focus", onFocus);

    // Best-effort final beat on unload via sendBeacon → server route
    const onUnload = () => {
      try {
        const blob = new Blob(
          [JSON.stringify({ sessionId, offline: true })],
          { type: "application/json" },
        );
        navigator.sendBeacon?.("/api/public/visitor-beacon", blob);
      } catch {
        /* noop */
      }
    };
    window.addEventListener("pagehide", onUnload);

    return () => {
      cancelled = true;
      clearInterval(heartbeat);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("pagehide", onUnload);
    };
  }, [currentPage]);
}


export function getVisitorSessionId(): string | null {
  if (typeof window === "undefined") return null;
  return localStorage.getItem(SESSION_KEY);
}

export function getOrCreateVisitorSessionId(): string | null {
  if (typeof window === "undefined") return null;
  return getOrCreateSessionId();
}

/** Mark current visitor as registered after form submit */
export async function markVisitorRegistered(registrationId: string) {
  const sessionId = getOrCreateVisitorSessionId();
  if (!sessionId) return;
  try {
    await markVisitorRegisteredFn({
      data: {
        sessionId,
        registrationId,
        currentPage: typeof window !== "undefined" ? window.location.pathname : undefined,
      },
    });
  } catch {
    await supabase
      .from("visitor_sessions")
      .update({ registered: true, registration_id: registrationId })
      .eq("session_id", sessionId);
  }
}
