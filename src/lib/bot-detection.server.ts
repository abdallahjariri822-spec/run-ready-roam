/**
 * Server-side bot detection.
 *
 * Scores every public write request on three axes:
 *   1. User-Agent plausibility (shape, known automation tokens, self-consistency)
 *   2. Network / header coherence (what a real browser always sends, proxy chains)
 *   3. Behaviour telemetry reported by the client (fill time, input activity)
 *
 * The result is a score + verdict. Callers reject on "reject" and may keep
 * (but flag) "suspicious". Behaviour signals only add score when the client
 * actually reported them, so old clients are never punished for silence.
 */

export type BotVerdict = "allow" | "suspicious" | "reject";

export type BotBehavior = {
  /** Date.now() when the form was rendered. */
  formLoadedAt?: number;
  /** navigator.webdriver */
  webdriver?: boolean;
  /** Number of keydown events observed on the form. */
  keystrokes?: number;
  /** Number of pointer/touch moves observed. */
  pointerMoves?: number;
  /** Number of paste events. */
  pasteCount?: number;
  /** Number of focus changes between fields. */
  focusChanges?: number;
  /** Total characters actually submitted (to compare against keystrokes). */
  typedChars?: number;
  /** new Date().getTimezoneOffset() */
  timezoneOffset?: number;
  screenWidth?: number;
  screenHeight?: number;
  hardwareConcurrency?: number;
  /** Honeypot fields — must stay empty. */
  honeypots?: (string | undefined | null)[];
};

export type BotSignal = { code: string; weight: number; detail?: string };

export type BotAssessment = {
  score: number;
  verdict: BotVerdict;
  signals: BotSignal[];
  ip: string;
  ua: string;
  /** True when a honeypot was filled: caller should fake success silently. */
  honeypot: boolean;
};

export const REJECT_THRESHOLD = 70;
export const SUSPICIOUS_THRESHOLD = 40;

export const MIN_FILL_MS = 2500;
export const MAX_FILL_MS = 60 * 60 * 1000;

/** Explicit automation / scripting agents. */
const AUTOMATION_UA = [
  /curl\//i,
  /wget\//i,
  /python-(requests|urllib|httpx)/i,
  /go-http-client/i,
  /okhttp/i,
  /java\//i,
  /libwww-perl/i,
  /scrapy/i,
  /httpclient/i,
  /axios\//i,
  /node-fetch/i,
  /postman/i,
  /insomnia/i,
  /apachebench/i,
  /\bab\/\d/i,
  /k6\//i,
  /vegeta/i,
  /siege/i,
  /headlesschrome/i,
  /phantomjs/i,
  /puppeteer/i,
  /playwright/i,
  /selenium/i,
  /electron\//i,
  /\bbot\b/i,
  /crawler/i,
  /spider/i,
  /slurp/i,
  /monitoring/i,
  /uptime/i,
];

/** Headers a real browser navigation/fetch always carries. */
type Headers = Record<string, string>;

export async function readRequestSignals(): Promise<{ ip: string; ua: string; headers: Headers }> {
  const { getRequestIP, getRequestHeader } = await import("@tanstack/react-start/server");

  const get = (name: string): string => {
    try {
      return String(getRequestHeader(name) ?? "");
    } catch {
      return "";
    }
  };

  let ip = "";
  try {
    ip = String(getRequestIP({ xForwardedFor: true }) ?? "");
  } catch {
    ip = "";
  }
  ip = ip || get("cf-connecting-ip") || get("x-real-ip") || "unknown";

  const names = [
    "user-agent",
    "accept",
    "accept-language",
    "accept-encoding",
    "sec-fetch-mode",
    "sec-fetch-site",
    "sec-fetch-dest",
    "sec-ch-ua",
    "sec-ch-ua-platform",
    "origin",
    "referer",
    "content-type",
    "x-forwarded-for",
    "via",
    "forwarded",
    "connection",
  ];
  const headers: Headers = {};
  for (const n of names) headers[n] = get(n);

  return { ip, ua: headers["user-agent"] ?? "", headers };
}

function scoreUserAgent(ua: string, signals: BotSignal[]) {
  if (!ua) {
    signals.push({ code: "ua_missing", weight: 60 });
    return;
  }
  if (ua.length < 20) {
    signals.push({ code: "ua_too_short", weight: 45, detail: String(ua.length) });
  }
  if (ua.length > 512) {
    signals.push({ code: "ua_too_long", weight: 25, detail: String(ua.length) });
  }
  const matched = AUTOMATION_UA.find((r) => r.test(ua));
  if (matched) {
    signals.push({ code: "ua_automation", weight: 80, detail: matched.source });
  }

  const looksBrowser = /mozilla\/5\.0/i.test(ua);
  if (!looksBrowser) {
    signals.push({ code: "ua_not_browser_shaped", weight: 40 });
  }

  // Self-consistency: platform tokens that cannot co-exist.
  const win = /windows nt/i.test(ua);
  const mac = /mac os x/i.test(ua);
  const linux = /\blinux\b/i.test(ua);
  const android = /\bandroid\b/i.test(ua);
  const ios = /\b(iphone|ipad)\b/i.test(ua);
  const platforms = [win, mac, linux && !android, android, ios].filter(Boolean).length;
  if (platforms === 0) {
    signals.push({ code: "ua_no_platform", weight: 25 });
  } else if (platforms > 1) {
    signals.push({ code: "ua_platform_conflict", weight: 30 });
  }
  if (win && ios) signals.push({ code: "ua_windows_ios", weight: 30 });

  // Chromium claims a version that must come with Safari + AppleWebKit tokens.
  if (/chrome\/\d+/i.test(ua) && !/applewebkit/i.test(ua)) {
    signals.push({ code: "ua_chrome_without_webkit", weight: 35 });
  }
  // Absurdly old major versions are almost always spoofed load-generators.
  const chromeMajor = Number(/chrome\/(\d+)/i.exec(ua)?.[1] ?? 0);
  if (chromeMajor > 0 && chromeMajor < 80) {
    signals.push({ code: "ua_chrome_ancient", weight: 25, detail: String(chromeMajor) });
  }
}

function scoreNetwork(ua: string, h: Headers, signals: BotSignal[]) {
  const browserish = /mozilla\/5\.0/i.test(ua);

  if (!h["accept"]) signals.push({ code: "no_accept", weight: 20 });
  if (!h["accept-language"]) signals.push({ code: "no_accept_language", weight: 25 });
  if (!h["accept-encoding"]) signals.push({ code: "no_accept_encoding", weight: 15 });

  // Browser-issued fetch/XHR always carries Sec-Fetch-* on every modern engine.
  if (browserish && !h["sec-fetch-mode"] && !h["sec-fetch-site"]) {
    signals.push({ code: "no_sec_fetch", weight: 30 });
  }
  // A UA claiming a modern Chromium must send client hints.
  const chromeMajor = Number(/chrome\/(\d+)/i.exec(ua)?.[1] ?? 0);
  if (chromeMajor >= 100 && !h["sec-ch-ua"]) {
    signals.push({ code: "no_client_hints", weight: 25 });
  }
  // Same-origin app calls always have an Origin or Referer.
  if (!h["origin"] && !h["referer"]) {
    signals.push({ code: "no_origin_or_referer", weight: 25 });
  }
  // Long proxy chains / anonymising relays.
  const hops = (h["x-forwarded-for"] ?? "").split(",").filter((s) => s.trim()).length;
  if (hops > 3) signals.push({ code: "long_proxy_chain", weight: 15, detail: String(hops) });
  if (h["via"] || h["forwarded"]) signals.push({ code: "proxy_headers", weight: 10 });
}

function scoreBehavior(b: BotBehavior | undefined, signals: BotSignal[]) {
  if (!b) return;

  if (b.webdriver === true) signals.push({ code: "webdriver_flag", weight: 80 });

  if (typeof b.formLoadedAt === "number" && b.formLoadedAt > 0) {
    const dt = Date.now() - b.formLoadedAt;
    if (dt < 0) signals.push({ code: "fill_time_future", weight: 40, detail: String(dt) });
    else if (dt < MIN_FILL_MS) signals.push({ code: "fill_time_too_fast", weight: 60, detail: `${dt}ms` });
    else if (dt > MAX_FILL_MS) signals.push({ code: "fill_time_stale", weight: 30, detail: `${dt}ms` });
  }

  const hasInputTelemetry =
    typeof b.keystrokes === "number" || typeof b.pointerMoves === "number";
  if (hasInputTelemetry) {
    const keys = b.keystrokes ?? 0;
    const moves = b.pointerMoves ?? 0;
    if (keys === 0 && moves === 0) {
      signals.push({ code: "no_human_input", weight: 55 });
    } else if (moves === 0 && keys > 0) {
      signals.push({ code: "no_pointer_activity", weight: 15 });
    }
    if (typeof b.typedChars === "number" && b.typedChars > 20) {
      const pastes = b.pasteCount ?? 0;
      if (keys < b.typedChars * 0.2 && pastes === 0) {
        signals.push({ code: "chars_without_keystrokes", weight: 35, detail: `${keys}/${b.typedChars}` });
      }
    }
  }

  if (typeof b.focusChanges === "number" && b.focusChanges === 0) {
    signals.push({ code: "no_focus_changes", weight: 20 });
  }
  if (typeof b.screenWidth === "number" && typeof b.screenHeight === "number") {
    if (b.screenWidth <= 0 || b.screenHeight <= 0) {
      signals.push({ code: "screen_zero", weight: 30 });
    } else if (b.screenWidth === 800 && b.screenHeight === 600) {
      signals.push({ code: "screen_headless_default", weight: 20 });
    }
  }
  if (typeof b.hardwareConcurrency === "number" && b.hardwareConcurrency <= 0) {
    signals.push({ code: "no_hardware_concurrency", weight: 15 });
  }
}

function honeypotFilled(b?: BotBehavior): boolean {
  return Boolean(b?.honeypots?.some((v) => typeof v === "string" && v.trim().length > 0));
}

/** Run the full detection pipeline for the current request. */
export async function assessRequest(behavior?: BotBehavior): Promise<BotAssessment> {
  const { ip, ua, headers } = await readRequestSignals();
  const signals: BotSignal[] = [];

  scoreUserAgent(ua, signals);
  scoreNetwork(ua, headers, signals);
  scoreBehavior(behavior, signals);

  const score = signals.reduce((sum, s) => sum + s.weight, 0);
  const verdict: BotVerdict =
    score >= REJECT_THRESHOLD ? "reject" : score >= SUSPICIOUS_THRESHOLD ? "suspicious" : "allow";

  return { score, verdict, signals, ip, ua, honeypot: honeypotFilled(behavior) };
}

/**
 * Header-only assessment for beacon endpoints that carry no behaviour data.
 * Beacons legitimately omit some headers, so callers should only hard-block
 * on `isHardBlocked` rather than the full score.
 */
export async function assessHeadersOnly(): Promise<BotAssessment> {
  return assessRequest(undefined);
}

/** True only for unambiguous automation: scripted agent or absent/garbage UA. */
export function isHardBlocked(a: BotAssessment): boolean {
  return a.signals.some(
    (s) => s.code === "ua_automation" || s.code === "ua_missing" || s.code === "ua_too_short",
  );
}

export function describeAssessment(a: BotAssessment): string {
  return `score=${a.score} verdict=${a.verdict} ip=${a.ip} signals=[${a.signals
    .map((s) => `${s.code}:${s.weight}${s.detail ? `(${s.detail})` : ""}`)
    .join(",")}] ua="${a.ua.slice(0, 90)}"`;
}

/** Persist a rejected/suspicious attempt to the audit log (best effort). */
export async function logBotAssessment(a: BotAssessment, source: string): Promise<void> {
  try {
    const { logSecurityEvent } = await import("@/lib/security-audit.server");
    await logSecurityEvent({
      event_type: "bot_detected",
      description: `Bot detection ${a.verdict} on ${source} (score ${a.score})`,
      metadata: {
        source,
        score: a.score,
        verdict: a.verdict,
        signals: a.signals,
        ip: a.ip,
        ua: a.ua.slice(0, 200),
      },
    });
  } catch (e) {
    console.warn("[bot-detection] audit log failed", e);
  }
}
