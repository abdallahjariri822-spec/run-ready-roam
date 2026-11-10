import "./lib/error-capture";

import { consumeLastCapturedError } from "./lib/error-capture";
import { renderErrorPage } from "./lib/error-page";

type ServerEntry = {
  fetch: (request: Request, env: unknown, ctx: unknown) => Promise<Response> | Response;
};

let serverEntryPromise: Promise<ServerEntry> | undefined;

async function getServerEntry(): Promise<ServerEntry> {
  if (!serverEntryPromise) {
    serverEntryPromise = import("@tanstack/react-start/server-entry").then(
      (m) => (m.default ?? m) as ServerEntry,
    );
  }
  return serverEntryPromise;
}

// h3 swallows in-handler throws into a normal 500 Response with body
// {"unhandled":true,"message":"HTTPError"} — try/catch alone never fires for those.
async function normalizeCatastrophicSsrResponse(response: Response): Promise<Response> {
  if (response.status < 500) return response;
  const contentType = response.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) return response;

  const body = await response.clone().text();
  if (!isH3SwallowedErrorBody(body)) return response;

  console.error(consumeLastCapturedError() ?? new Error(`h3 swallowed SSR error: ${body}`));
  return new Response(renderErrorPage(), {
    status: 500,
    headers: { "content-type": "text/html; charset=utf-8" },
  });
}

function isH3SwallowedErrorBody(body: string): boolean {
  try {
    const payload = JSON.parse(body) as { unhandled?: unknown; message?: unknown };
    return payload.unhandled === true && payload.message === "HTTPError";
  } catch {
    return false;
  }
}

function isServerFnRequest(request: Request): boolean {
  try {
    return new URL(request.url).pathname.startsWith("/_serverFn/");
  } catch {
    return false;
  }
}

export default {
  async fetch(request: Request, env: unknown, ctx: unknown) {
    const isServerFn = isServerFnRequest(request);
    try {
      const handler = await getServerEntry();
      const response = await handler.fetch(request, env, ctx);
      // Don't swap server-function JSON error responses for the HTML error page —
      // clients (useQuery, AdminGuard) need the structured error to react (e.g. redirect
      // to /auth on UNAUTHORIZED_ADMIN) instead of showing a full-screen crash.
      if (isServerFn) return response;
      return await normalizeCatastrophicSsrResponse(response);
    } catch (error) {
      console.error(error);
      if (isServerFn) {
        return new Response(
          JSON.stringify({ error: (error as Error)?.message ?? "Server error" }),
          { status: 500, headers: { "content-type": "application/json; charset=utf-8" } },
        );
      }
      return new Response(renderErrorPage(), {
        status: 500,
        headers: { "content-type": "text/html; charset=utf-8" },
      });
    }
  },
};
