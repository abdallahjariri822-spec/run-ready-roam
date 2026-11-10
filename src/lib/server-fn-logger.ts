import { createMiddleware } from "@tanstack/react-start";
import { getRequest } from "@tanstack/react-start/server";

function describeError(error: unknown) {
  if (error instanceof Error) {
    return { name: error.name, message: error.message, stack: error.stack ?? null };
  }
  return { name: "UnknownError", message: String(error), stack: null };
}

export const serverFnLogger = createMiddleware({ type: "function" }).server(
  async ({ next }) => {
    const startedAt = Date.now();
    try {
      return await next();
    } catch (error) {
      const detail = describeError(error);
      const durationMs = Date.now() - startedAt;
      try {
        const req = getRequest();
        const url = new URL(req.url);
        const fnId =
          url.searchParams.get("_serverFnId") ||
          url.pathname.split("/_serverFn/")[1]?.split("?")[0] ||
          null;
        const { recordServerFnError } = await import("./server-fn-error-store.server");
        recordServerFnError({
          fnId,
          path: url.pathname.slice(0, 500),
          method: req.method,
          durationMs,
          ...detail,
        });
      } catch {
        /* recording is best-effort */
      }
      console.error("[server-fn-error]", { ...detail, durationMs });
      throw error;
    }
  },
);
