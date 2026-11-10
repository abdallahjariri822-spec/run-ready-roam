import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

/** Old/guessed admin path hit: alert only, always returns 404-ish nothing. */
export const honeypotTriggerFn = createServerFn({ method: "POST" })
  .inputValidator((input) => z.object({ path: z.string().max(200) }).parse(input))
  .handler(async ({ data }) => {
    const { handleHoneypot } = await import("./honeypot.server");
    await handleHoneypot(data.path);
    return { ok: true as const };
  });

/** Admin login page opened: background alert, page renders normally. */
export const loginPageAccessFn = createServerFn({ method: "POST" })
  .inputValidator((input) =>
    z
      .object({
        path: z.string().max(200),
        stealth: z.string().max(200).optional(),
      })
      .parse(input),
  )
  .handler(async ({ data }) => {
    const { handleLoginPageAccess } = await import("./access-log.server");
    await handleLoginPageAccess(data.path, data.stealth ?? null);
    return { ok: true as const };
  });
