import { useCallback, useEffect, useState } from "react";

const STORAGE_KEY = "admin:debugLayout";

function readInitial(): boolean {
  if (typeof window === "undefined") return false;
  try {
    const p = new URLSearchParams(window.location.search);
    if (p.get("debugLayout") === "1") return true;
    return window.localStorage.getItem(STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

/** Interactive debug-layout flag. Reads ?debugLayout=1 / localStorage, and
 *  toggles with Ctrl/Cmd+D. Also exposes window.__toggleDebugLayout() for
 *  Playwright and manual use. */
export function useDebugLayout(): [boolean, () => void] {
  const [on, setOn] = useState<boolean>(() => readInitial());

  const toggle = useCallback(() => {
    setOn((v) => {
      const next = !v;
      try {
        window.localStorage.setItem(STORAGE_KEY, next ? "1" : "0");
      } catch {
        /* ignore */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && (e.key === "d" || e.key === "D")) {
        e.preventDefault();
        toggle();
      }
    };
    (window as unknown as { __toggleDebugLayout?: () => void }).__toggleDebugLayout = toggle;
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      delete (window as unknown as { __toggleDebugLayout?: () => void }).__toggleDebugLayout;
    };
  }, [toggle]);

  return [on, toggle];
}
