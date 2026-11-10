// User-Agent parsing: device type, OS, browser, bot detection.

export type DeviceType = "Mobile" | "Desktop" | "Tablet" | "Bot";

export type DeviceInfo = {
  type: DeviceType;
  os: string;
  browser: string;
  isBot: boolean;
  raw: string;
};

const BOT_PATTERNS = [
  /bot\b/i,
  /crawl/i,
  /spider/i,
  /slurp/i,
  /nikto/i,
  /nmap/i,
  /sqlmap/i,
  /curl\//i,
  /wget\//i,
  /python-(requests|urllib|httpx)/i,
  /go-http-client/i,
  /okhttp/i,
  /scrapy/i,
  /postman/i,
  /headlesschrome/i,
  /phantomjs/i,
  /puppeteer/i,
  /playwright/i,
  /selenium/i,
  /masscan/i,
  /zgrab/i,
];

function detectOS(ua: string): string {
  if (/windows nt/i.test(ua)) return "Windows";
  if (/(iphone|ipad|ipod)/i.test(ua)) return "iOS";
  if (/mac os x/i.test(ua)) return "macOS";
  if (/android/i.test(ua)) return "Android";
  if (/linux/i.test(ua)) return "Linux";
  return "Unknown";
}

function detectBrowser(ua: string): string {
  if (/edg[ea]?\//i.test(ua)) return "Edge";
  if (/opr\/|opera/i.test(ua)) return "Opera";
  if (/firefox\/|fxios/i.test(ua)) return "Firefox";
  if (/chrome\/|crios/i.test(ua)) return "Chrome";
  if (/safari\//i.test(ua)) return "Safari";
  return "Unknown";
}

export function parseDeviceInfo(userAgent: string | null | undefined): DeviceInfo {
  const ua = (userAgent ?? "").trim();
  const isBot = !ua || BOT_PATTERNS.some((r) => r.test(ua));

  let type: DeviceType;
  if (isBot) type = "Bot";
  else if (/ipad|tablet|(android(?!.*mobile))/i.test(ua)) type = "Tablet";
  else if (/mobi|iphone|ipod|android/i.test(ua)) type = "Mobile";
  else type = "Desktop";

  return {
    type,
    os: detectOS(ua),
    browser: detectBrowser(ua),
    isBot,
    raw: ua || "(empty)",
  };
}

export function describeDeviceType(t: DeviceType): string {
  if (t === "Mobile") return "Mobile (جوال)";
  if (t === "Desktop") return "Desktop (لابتوب)";
  if (t === "Tablet") return "Tablet (تابلت)";
  return "Bot/Script (بوت)";
}
