// Instant Telegram alerts for admin security events (server-only).
import { parseDeviceInfo, describeDeviceType } from "./device-info";

const MAX_ATTEMPTS = 4; // 1 try + 3 retries
const BASE_DELAY_MS = 400; // 400ms, 800ms, 1600ms, 3200ms (+ jitter)

function sleep(ms: number): Promise<void> {
  return new Promise((r) => setTimeout(r, ms));
}

async function persistTelegramFailure(
  message: string,
  attempts: number,
  lastError: string,
  statusCode: number | null,
): Promise<void> {
  try {
    const { supabaseAdmin } = await import("@/integrations/supabase-ext/client.server");
    await supabaseAdmin.from("telegram_alert_failures").insert({
      message: message.slice(0, 4000),
      attempts,
      last_error: lastError.slice(0, 1000),
      status_code: statusCode,
    });
  } catch (persistErr) {
    console.error("[Telegram] failed to persist failure row:", persistErr);
  }
}

/**
 * Send a Telegram alert with exponential-backoff retries.
 * On permanent failure, persists the message to `telegram_alert_failures` so
 * nothing is lost silently. Never throws.
 */
export async function sendTelegramAlert(message: string): Promise<{ ok: boolean; attempts: number }> {
  const BOT_TOKEN = process.env.TELEGRAM_BOT_TOKEN;
  const CHAT_ID = process.env.TELEGRAM_CHAT_ID;
  if (!BOT_TOKEN || !CHAT_ID) {
    console.warn("[Telegram] Bot not configured");
    await persistTelegramFailure(message, 0, "bot_not_configured", null);
    return { ok: false, attempts: 0 };
  }

  let lastError = "";
  let lastStatus: number | null = null;

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
    try {
      const res = await fetch(
        `https://api.telegram.org/bot${BOT_TOKEN}/sendMessage`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: CHAT_ID,
            text: message,
            parse_mode: "HTML",
          }),
        },
      );
      if (res.ok) return { ok: true, attempts: attempt };
      lastStatus = res.status;
      lastError = await res.text().catch(() => `HTTP ${res.status}`);
      // 4xx (except 429) are permanent — don't retry.
      if (res.status >= 400 && res.status < 500 && res.status !== 429) break;
    } catch (e) {
      lastError = e instanceof Error ? e.message : String(e);
    }
    if (attempt < MAX_ATTEMPTS) {
      const delay = BASE_DELAY_MS * 2 ** (attempt - 1) + Math.floor(Math.random() * 200);
      await sleep(delay);
    }
  }

  console.error(`[Telegram] Permanent failure after ${MAX_ATTEMPTS} attempts:`, lastError);
  await persistTelegramFailure(message, MAX_ATTEMPTS, lastError, lastStatus);
  return { ok: false, attempts: MAX_ATTEMPTS };
}

type AdminEventStatus = "success" | "failed" | "blocked" | "rate_limited";

const ICONS: Record<AdminEventStatus, string> = {
  success: "✅",
  failed: "🚨",
  blocked: "🚫",
  rate_limited: "⛔",
};

export async function notifyAdminEvent(
  ip: string,
  status: AdminEventStatus,
  reason?: string,
) {
  const text = `
${ICONS[status]} <b>Admin ${status.toUpperCase()}</b>

🌐 IP: <code>${ip}</code>
⏰ Time: ${new Date().toLocaleString("en-JO", { timeZone: "Asia/Amman" })}
${reason ? `\n❌ Reason: ${reason}` : ""}
  `.trim();

  await sendTelegramAlert(text);
}

/** Fire-and-forget variant: never blocks the request path. */
export function notifyAdminEventAsync(
  ip: string,
  status: AdminEventStatus,
  reason?: string,
) {
  void notifyAdminEvent(ip, status, reason).catch(() => {});
}

// ---------------------------------------------------------------------------
// Access alerts (honeypot / login page / failed login) with device details.
// ---------------------------------------------------------------------------

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

function deviceBlock(ip: string, path: string, userAgent: string): string {
  const d = parseDeviceInfo(userAgent);
  return [
    `🌐 IP: <code>${escapeHtml(ip || "unknown")}</code>`,
    `🎯 المسار: <code>${escapeHtml(path || "-")}</code>`,
    `📱 الجهاز:`,
    `• النوع: ${describeDeviceType(d.type)}`,
    `• النظام: ${d.os}`,
    `• المتصفح: ${d.browser}`,
    `• هل بوت/سكريبت: ${d.isBot ? "⚠️ نعم!" : "لا"}`,
    `🧾 UA: <code>${escapeHtml(d.raw.slice(0, 180))}</code>`,
    `⏰ الوقت: ${new Date().toLocaleString("en-JO", { timeZone: "Asia/Amman" })}`,
  ].join("\n");
}

export async function notifyHoneypotTrigger(ip: string, path: string, userAgent: string) {
  return sendTelegramAlert(
    `🍯 <b>HONEYPOT TRIGGERED</b>\n\n${deviceBlock(ip, path, userAgent)}`,
  );
}

export async function notifyLoginPageAccess(ip: string, path: string, userAgent: string) {
  return sendTelegramAlert(
    `🔔 <b>دخول على صفحة تسجيل الدخول</b>\n\n${deviceBlock(ip, path, userAgent)}`,
  );
}

export async function notifyFailedLogin(
  ip: string,
  userAgent: string,
  reason?: string,
  path = "/login",
) {
  return sendTelegramAlert(
    `🚨 <b>محاولة دخول فاشلة</b>\n\n${deviceBlock(ip, path, userAgent)}` +
      (reason ? `\n❌ السبب: ${escapeHtml(reason)}` : ""),
  );
}
