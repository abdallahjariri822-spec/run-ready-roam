// Access logging for the secret admin login path + failed logins — server-only.

import { readAccessMeta } from "./honeypot.server";

/** Someone opened the admin login page. Page still renders normally. */
export async function handleLoginPageAccess(
  path: string,
  stealthCode?: string | null,
): Promise<void> {
  const { isStealthRequest } = await import("./stealth.server");
  if (await isStealthRequest(stealthCode)) return;

  const meta = await readAccessMeta(path);
  const { shouldNotifyDurable, recordAccessAttempt } = await import("./access-dedupe.server");
  const shouldSend = await shouldNotifyDurable("login_page", meta.ip, meta.path);

  await recordAccessAttempt({
    kind: "login_page",
    ip: meta.ip,
    path: meta.path,
    userAgent: meta.userAgent,
    notified: shouldSend,
    suppressed: !shouldSend,
  });

  if (!shouldSend) return;

  const { notifyLoginPageAccess } = await import("./telegram.server");
  await notifyLoginPageAccess(meta.ip, meta.path, meta.userAgent);

  try {
    const { logSecurityEvent } = await import("./security-audit.server");
    await logSecurityEvent({
      event_type: "login_page_access",
      description: `فتح صفحة تسجيل دخول الإدارة: ${meta.path}`,
      metadata: { ip: meta.ip, path: meta.path, ua: meta.userAgent.slice(0, 200) },
    });
  } catch {
    /* best effort */
  }
}

/** Failed admin login attempt — immediate alert with device details.
 *  Failed logins are NOT deduped (every attempt is security-relevant). */
export async function handleFailedLogin(
  path: string,
  reason?: string,
  stealthCode?: string | null,
): Promise<void> {
  const { isStealthRequest } = await import("./stealth.server");
  if (await isStealthRequest(stealthCode)) return;

  const meta = await readAccessMeta(path);
  const { recordAccessAttempt } = await import("./access-dedupe.server");

  await recordAccessAttempt({
    kind: "failed_login",
    ip: meta.ip,
    path: meta.path,
    userAgent: meta.userAgent,
    reason: reason ?? null,
    notified: true,
  });

  const { notifyFailedLogin } = await import("./telegram.server");
  await notifyFailedLogin(meta.ip, meta.userAgent, reason, meta.path);
}
