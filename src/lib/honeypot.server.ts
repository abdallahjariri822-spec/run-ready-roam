// Honeypot handler — silent 404 + durable dedupe + Telegram alert + audit row.

type Meta = { ip: string; path: string; userAgent: string };

export async function readAccessMeta(path: string): Promise<Meta> {
  const { getClientIP } = await import("./ip-guard.server");
  let userAgent = "";
  try {
    const { getRequestHeader } = await import("@tanstack/react-start/server");
    userAgent = String(getRequestHeader("user-agent") ?? "");
  } catch {
    userAgent = "";
  }
  return { ip: await getClientIP(), path, userAgent };
}

/** Old/guessed admin paths: silent 404 + background alert. Never opens a session. */
export async function handleHoneypot(path: string): Promise<void> {
  const { isStealthRequest } = await import("./stealth.server");
  if (await isStealthRequest(null)) return;

  const meta = await readAccessMeta(path);
  const { shouldNotifyDurable, recordAccessAttempt } = await import("./access-dedupe.server");
  const shouldSend = await shouldNotifyDurable("honeypot", meta.ip, meta.path);

  await recordAccessAttempt({
    kind: "honeypot",
    ip: meta.ip,
    path: meta.path,
    userAgent: meta.userAgent,
    notified: shouldSend,
    suppressed: !shouldSend,
  });

  if (!shouldSend) return;

  const { notifyHoneypotTrigger } = await import("./telegram.server");
  await notifyHoneypotTrigger(meta.ip, meta.path, meta.userAgent);

  try {
    const { logSecurityEvent } = await import("./security-audit.server");
    await logSecurityEvent({
      event_type: "honeypot_triggered",
      description: `محاولة وصول لمسار قديم: ${meta.path}`,
      metadata: { ip: meta.ip, path: meta.path, ua: meta.userAgent.slice(0, 200) },
    });
  } catch {
    /* best effort */
  }
}
