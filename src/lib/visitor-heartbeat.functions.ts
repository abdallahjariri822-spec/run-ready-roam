import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

// Stub for admin-only project: heartbeat is a no-op.
export const heartbeatVisitorFn = createServerFn({ method: "POST" })
  .inputValidator((i) =>
    z.object({ sessionId: z.string(), currentPage: z.string().optional() }).parse(i),
  )
  .handler(async () => ({ ok: true as const }));
