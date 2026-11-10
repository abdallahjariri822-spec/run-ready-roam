import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

// Stub: visitor metadata capture is not part of the admin-only dashboard.
export const captureVisitorMetaFn = createServerFn({ method: "POST" })
  .inputValidator((i) =>
    z.object({ sessionId: z.string(), currentPage: z.string().optional() }).parse(i),
  )
  .handler(async () => ({ ok: true as const }));

export const markVisitorRegisteredFn = createServerFn({ method: "POST" })
  .inputValidator((i) =>
    z
      .object({
        sessionId: z.string(),
        registrationId: z.string(),
        currentPage: z.string().optional(),
      })
      .parse(i),
  )
  .handler(async () => ({ ok: true as const }));
