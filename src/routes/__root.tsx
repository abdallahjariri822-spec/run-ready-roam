import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  Outlet,
  Link,
  createRootRouteWithContext,
  useRouter,
  HeadContent,
  Scripts,
} from "@tanstack/react-router";
import { useEffect, useState, type ReactNode } from "react";

import appCss from "../styles.css?url";
import { reportLovableError } from "../lib/lovable-error-reporting";
import { installClientErrorTracker } from "../lib/client-error-tracker";
import { BuildVersionWatcher } from "../components/BuildVersionWatcher";
import { Toaster } from "../components/ui/sonner";


function NotFoundComponent() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-fs-2xl font-bold text-foreground">404</h1>
        <h2 className="mt-4 text-fs-xl font-semibold text-foreground">Page not found</h2>
        <p className="mt-2 text-fs-md text-muted-foreground">
          The page you're looking for doesn't exist or has been moved.
        </p>
        <div className="mt-6">
          <Link
            to="/"
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-fs-md font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            Go home
          </Link>
        </div>
      </div>
    </div>
  );
}

function isChunkLoadError(error: Error): boolean {
  const msg = `${error?.name ?? ""} ${error?.message ?? ""}`.toLowerCase();
  return (
    msg.includes("chunkloaderror") ||
    msg.includes("failed to fetch dynamically imported module") ||
    msg.includes("importing a module script failed") ||
    msg.includes("error loading dynamically imported module") ||
    msg.includes("unable to preload css")
  );
}

const CHUNK_RETRY_KEY = "admin:chunk-retry-count";
const CHUNK_RETRY_MAX = 3;

function readChunkRetries(): number {
  if (typeof window === "undefined") return 0;
  try {
    const n = Number(window.sessionStorage.getItem(CHUNK_RETRY_KEY) ?? "0");
    return Number.isFinite(n) ? n : 0;
  } catch {
    return 0;
  }
}

function writeChunkRetries(n: number) {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(CHUNK_RETRY_KEY, String(n));
  } catch {
    /* ignore */
  }
}

async function hardReload() {
  if (typeof window === "undefined") return;
  try {
    if ("caches" in window) {
      const keys = await caches.keys();
      await Promise.all(keys.map((k) => caches.delete(k)));
    }
  } catch {
    /* ignore */
  }
  const url = new URL(window.location.href);
  url.searchParams.set("_cb", String(Date.now()));
  window.location.replace(url.toString());
}

function ErrorComponent({ error, reset }: { error: Error; reset: () => void }) {
  console.error(error);
  const router = useRouter();
  const chunkError = isChunkLoadError(error);
  const [retryIn, setRetryIn] = useState<number | null>(null);

  useEffect(() => {
    reportLovableError(error, {
      boundary: "tanstack_root_error_component",
      chunkLoadError: chunkError,
    });
  }, [error, chunkError]);

  // Auto-retry chunk load errors with exponential backoff (1s, 2s, 4s), max 3.
  useEffect(() => {
    if (!chunkError) {
      writeChunkRetries(0);
      return;
    }
    const attempt = readChunkRetries();
    if (attempt >= CHUNK_RETRY_MAX) return;
    const delayMs = 1000 * Math.pow(2, attempt);
    writeChunkRetries(attempt + 1);
    setRetryIn(Math.ceil(delayMs / 1000));
    const tick = setInterval(() => {
      setRetryIn((s) => (s == null || s <= 1 ? 0 : s - 1));
    }, 1000);
    const t = setTimeout(() => {
      void hardReload();
    }, delayMs);
    return () => {
      clearTimeout(t);
      clearInterval(tick);
    };
  }, [chunkError]);

  const title = chunkError ? "تحديث جديد متاح" : "تعذّر تحميل الصفحة";
  const body = chunkError
    ? retryIn != null
      ? `تم نشر إصدار جديد. سيُعاد التحميل تلقائياً خلال ${retryIn} ث…`
      : "تم نشر إصدار جديد من التطبيق. اضغط «تحديث الآن» لجلب أحدث نسخة."
    : "حدث خطأ غير متوقع. جرّب إعادة المحاولة أو ارجع للرئيسية.";

  return (
    <div dir="rtl" className="flex min-h-screen items-center justify-center bg-background px-4">
      <div className="max-w-md text-center">
        <h1 className="text-fs-xl font-semibold tracking-tight text-foreground">{title}</h1>
        <p className="mt-2 text-fs-md text-muted-foreground">{body}</p>
        {!chunkError && error?.message ? (
          <p className="mt-3 rounded-md border border-border/60 bg-muted/40 px-3 py-2 text-fs-2xs text-muted-foreground break-words">
            {error.message.slice(0, 240)}
          </p>
        ) : null}
        <div className="mt-6 flex flex-wrap justify-center gap-2">
          <button
            onClick={() => {
              if (chunkError) {
                void hardReload();
                return;
              }
              router.invalidate();
              reset();
            }}
            className="inline-flex items-center justify-center rounded-md bg-primary px-4 py-2 text-fs-md font-medium text-primary-foreground transition-colors hover:bg-primary/90"
          >
            {chunkError ? "تحديث الآن" : "إعادة المحاولة"}
          </button>
          <a
            href="/"
            className="inline-flex items-center justify-center rounded-md border border-input bg-background px-4 py-2 text-fs-md font-medium text-foreground transition-colors hover:bg-accent"
          >
            الرئيسية
          </a>
        </div>
      </div>
    </div>
  );
}


export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  head: () => ({
    meta: [
      { charSet: "utf-8" },
      { name: "viewport", content: "width=device-width, initial-scale=1, viewport-fit=cover" },
      { title: "لوحة الإدارة" },
      { name: "description", content: "." },
      { name: "robots", content: "noindex, nofollow" },
      { name: "theme-color", content: "#0b1426" },
      { name: "apple-mobile-web-app-capable", content: "yes" },
      { name: "mobile-web-app-capable", content: "yes" },
      { name: "apple-mobile-web-app-status-bar-style", content: "black-translucent" },
      { name: "apple-mobile-web-app-title", content: "الإدارة" },
      { property: "og:title", content: "لوحة الإدارة" },
      { name: "twitter:title", content: "لوحة الإدارة" },
      { property: "og:description", content: "." },
      { name: "twitter:description", content: "." },
      { name: "twitter:card", content: "summary_large_image" },
      { property: "og:type", content: "website" },
    ],

    links: [
      { rel: "stylesheet", href: appCss },
      { rel: "manifest", href: "/manifest.webmanifest" },
      { rel: "apple-touch-icon", href: "/favicon.ico" },
      { rel: "preconnect", href: "https://mbmkwmzuzbqktjnsopvp.supabase.co", crossOrigin: "anonymous" },
      { rel: "dns-prefetch", href: "https://mbmkwmzuzbqktjnsopvp.supabase.co" },
    ],
  }),
  shellComponent: RootShell,
  component: RootComponent,
  notFoundComponent: NotFoundComponent,
  errorComponent: ({ error, reset }) => <ErrorComponent error={error as Error} reset={reset} />,
});

function RootShell({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className="dark" suppressHydrationWarning>
      <head>
        <HeadContent />
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var t=localStorage.getItem('admin-theme');var d=document.documentElement;if(t==='light'){d.classList.remove('dark');}else{d.classList.add('dark');}}catch(e){}})();`,
          }}
        />
      </head>
      <body>
        {children}
        <Scripts />
      </body>
    </html>
  );
}

function RootComponent() {
  const { queryClient } = Route.useRouteContext();
  const router = useRouter();
  useEffect(() => {
    installClientErrorTracker();
    // Sentry اختياري — يُفعّل فقط عند وجود VITE_SENTRY_DSN
    import("../lib/sentry-init").then((m) => m.initSentryOnce()).catch(() => {});
    // Web Vitals + custom perf logs (dev + prod). No-op on server.
    import("../lib/perf-metrics").then((m) => m.startWebVitalsReporting()).catch(() => {});

    // Prefetch main dashboard route + heavy ItemCard chunk during idle time so
    // the first navigation to /mafia911 renders instantly.
    const win = window as unknown as {
      requestIdleCallback?: (cb: () => void) => number;
      cancelIdleCallback?: (h: number) => void;
    };
    const ric = win.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 200));
    const handle = ric(() => {
      router.preloadRoute({ to: "/mafia911" }).catch(() => {});
      import("../components/ItemCard").catch(() => {});
    });
    return () => {
      if (win.cancelIdleCallback) win.cancelIdleCallback(handle);
      else window.clearTimeout(handle);
    };
  }, [router]);

  return (
    <QueryClientProvider client={queryClient}>
      <BuildVersionWatcher />
      {/* Required: nested routes render here. Removing <Outlet /> breaks all child routes. */}
      <Outlet />
      <Toaster
        position="top-center"
        offset={80}
        visibleToasts={2}
        expand={false}
        style={{ zIndex: 2147483000 }}
      />
    </QueryClientProvider>
  );
}
