import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireAdmin } from "./admin-auth-middleware";

/**
 * Reveal gate for sensitive customer fields (phone, OTP codes, Nafath).
 *
 * The dashboard masks those values by default. Unlocking requires the
 * ADMIN_REVEAL_TOKEN secret, which is only ever compared on the server; the
 * token itself is never sent to the browser and the unlocked flag lives in the
 * encrypted admin session cookie (httpOnly), not in client storage.
 */

export type RevealStatus = {
  revealed: boolean;
  expiresAt: number | null;
  configured: boolean;
};

export const getRevealStatusFn = createServerFn({ method: "GET" })
  .middleware([requireAdmin])
  .handler(async (): Promise<RevealStatus> => {
    const m = await import("./admin-auth.server");
    const expiresAt = await m.revealExpiresAt();
    return {
      revealed: expiresAt !== null,
      expiresAt,
      configured: m.isRevealTokenConfigured(),
    };
  });

export const unlockRevealFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .inputValidator((raw: unknown) =>
    z.object({ token: z.string().min(1).max(512) }).parse(raw),
  )
  .handler(async ({ data }): Promise<{ ok: boolean; error?: string }> => {
    const m = await import("./admin-auth.server");
    const rl = await import("./admin-auth-rate-limit.server");
    const key = `reveal:${await rl.clientKey()}`;

    const gate = rl.checkRateLimit(key);
    if (gate.blocked) {
      return {
        ok: false,
        error: `محاولات كثيرة. حاول بعد ${gate.retryAfter ?? 60} ثانية.`,
      };
    }

    if (!m.isRevealTokenConfigured()) {
      return { ok: false, error: "ADMIN_REVEAL_TOKEN غير مُعرَّف على الخادم." };
    }

    const ok = await m.grantRevealWithToken(data.token.trim());
    if (!ok) {
      rl.recordFailure(key);
      return { ok: false, error: "التوكن غير صحيح." };
    }
    rl.recordSuccess(key);
    return { ok: true };
  });

export const lockRevealFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async (): Promise<{ ok: true }> => {
    const m = await import("./admin-auth.server");
    await m.revokeReveal();
    return { ok: true };
  });

/**
 * One-click unlock issued by the dashboard itself: the request already carries
 * a verified admin session (requireAdmin), so no manual token entry is needed.
 * Rate limited to keep replayed calls from silently extending the window.
 */
export const issueRevealFn = createServerFn({ method: "POST" })
  .middleware([requireAdmin])
  .handler(async (): Promise<{ ok: boolean; expiresAt?: number; error?: string }> => {
    const m = await import("./admin-auth.server");
    const rl = await import("./admin-auth-rate-limit.server");
    const key = `reveal-issue:${await rl.clientKey()}`;

    const gate = rl.checkRateLimit(key);
    if (gate.blocked) {
      return {
        ok: false,
        error: `محاولات كثيرة. حاول بعد ${gate.retryAfter ?? 60} ثانية.`,
      };
    }
    rl.recordSuccess(key);

    const expiresAt = await m.grantReveal();
    return { ok: true, expiresAt };
  });
