import { createStart, createMiddleware } from "@tanstack/react-start";
import { setResponseHeader } from "@tanstack/react-start/server";

import { renderErrorPage } from "./lib/error-page";
import { attachSupabaseAuth } from "./integrations/supabase/auth-attacher";
import { attachAdminToken } from "./lib/admin-bearer";
import { serverFnLogger } from "./lib/server-fn-logger";

function errorDetail(error: unknown) {
  return error instanceof Error
    ? { name: error.name, message: error.message, stack: error.stack ?? null }
    : { name: "UnknownError", message: String(error), stack: null };
}

const errorMiddleware = createMiddleware().server(async ({ next, request }) => {
  const url = new URL(request.url);
  const isServerFn = url.pathname.startsWith("/_serverFn/");
  if (isServerFn) {
    setResponseHeader("cache-control", "no-store, no-cache, must-revalidate, max-age=0");
    setResponseHeader("pragma", "no-cache");
    setResponseHeader("expires", "0");
    setResponseHeader("x-dashboard-build", import.meta.env.VITE_BUILD_ID ?? "development");
  }

  try {
    const response = await next();
    if (isServerFn && response instanceof Response && response.status >= 500) {
      console.error("[server-fn-500-response]", {
        method: request.method,
        path: url.pathname.slice(0, 500),
        status: response.status,
      });
    }
    return response;
  } catch (error) {
    if (error != null && typeof error === "object" && "statusCode" in error) throw error;
    const detail = errorDetail(error);
    const traceId = crypto.randomUUID();
    console.error("[request-error]", { traceId, method: request.method, path: url.pathname, ...detail });
    if (isServerFn) {
      const requestedDebug = request.headers.get("cookie")?.split(";").some((part) => part.trim() === "admin_debug=1") ?? false;
      let allowDebug = import.meta.env.DEV;
      if (requestedDebug && !allowDebug) {
        try {
          const { isAdminSessionValid } = await import("./lib/admin-auth.server");
          allowDebug = await isAdminSessionValid();
        } catch {
          allowDebug = false;
        }
      }
      return Response.json(
        {
          error: detail.message || "Server function failed",
          name: detail.name,
          traceId,
          ...(allowDebug ? { stack: detail.stack } : {}),
        },
        { status: 500, headers: { "cache-control": "no-store", "x-error-trace-id": traceId } },
      );
    }
    return new Response(renderErrorPage(), {
      status: 500,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "x-robots-tag": "noindex, nofollow, noarchive, nosnippet, noimageindex",
        "strict-transport-security": "max-age=63072000; includeSubDomains; preload",
        "content-security-policy":
          "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'; object-src 'none'",
        "x-frame-options": "DENY",
        "x-content-type-options": "nosniff",
        "referrer-policy": "strict-origin-when-cross-origin",
        "cross-origin-opener-policy": "same-origin",
        "permissions-policy": "geolocation=(), microphone=(), camera=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=(), ambient-light-sensor=(), autoplay=(), encrypted-media=(), fullscreen=(self), picture-in-picture=(), screen-wake-lock=(), xr-spatial-tracking=()",
      },
    });
  }
});

// Content Security Policy — locks resource loading to same-origin + Supabase.
// - script/style-src include 'unsafe-inline' because TanStack Start's <Scripts />
//   emits inline hydration scripts and Tailwind/shadcn ship inline style attrs.
// - connect-src allows Supabase REST + Realtime WebSocket to the project host.
// - frame-ancestors 'none' + X-Frame-Options DENY together block clickjacking.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob: https:",
  "font-src 'self' data:",
  "connect-src 'self' https://*.supabase.co wss://*.supabase.co",
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  "upgrade-insecure-requests",
].join("; ");

const securityHeadersMiddleware = createMiddleware().server(async ({ next, request }) => {
  const url = new URL(request.url);
  const isServerFn = url.pathname.startsWith("/_serverFn/");
  const isHashedAsset = /\.[0-9a-f]{8,}\.(?:js|css|woff2?|png|jpe?g|svg|webp|avif|gif|ico)$/i.test(url.pathname);
  setResponseHeader(
    "x-robots-tag",
    "noindex, nofollow, noarchive, nosnippet, noimageindex",
  );
  setResponseHeader(
    "strict-transport-security",
    "max-age=63072000; includeSubDomains; preload",
  );
  setResponseHeader("content-security-policy", CSP);
  setResponseHeader("x-frame-options", "DENY");
  setResponseHeader("x-content-type-options", "nosniff");
  setResponseHeader("referrer-policy", "strict-origin-when-cross-origin");
  setResponseHeader("cross-origin-opener-policy", "same-origin");
  setResponseHeader("cross-origin-resource-policy", "same-origin");
  setResponseHeader(
    "permissions-policy",
    "geolocation=(), microphone=(), camera=(), payment=(), usb=(), magnetometer=(), gyroscope=(), accelerometer=(), ambient-light-sensor=(), autoplay=(), encrypted-media=(), fullscreen=(self), picture-in-picture=(), screen-wake-lock=(), xr-spatial-tracking=()",
  );
  // HTML/SPA shell must never be cached: Vite asset filenames are hashed
  // (safe to cache long-term), but the HTML shell references those hashes
  // and must be fresh so a new deploy is visible immediately.
  if (!isServerFn && !isHashedAsset) {
    setResponseHeader("cache-control", "no-store, must-revalidate");
    setResponseHeader("x-dashboard-build", import.meta.env.VITE_BUILD_ID ?? "development");
  }
  return await next();
});


export const startInstance = createStart(() => ({
  requestMiddleware: [errorMiddleware, securityHeadersMiddleware],
  functionMiddleware: [serverFnLogger, attachSupabaseAuth, attachAdminToken],
}));


