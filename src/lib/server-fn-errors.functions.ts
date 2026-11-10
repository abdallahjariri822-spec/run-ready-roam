import { createServerFn } from "@tanstack/react-start";
import { requireAdmin } from "@/lib/admin-auth-middleware";

export const getRecentServerFnErrorsFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { getRecentServerFnErrors } = await import("./server-fn-error-store.server");
    return { errors: getRecentServerFnErrors(10) };
  });

export const clearServerFnErrorsFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async () => {
    const { clearServerFnErrors } = await import("./server-fn-error-store.server");
    clearServerFnErrors();
    return { ok: true as const };
  });
