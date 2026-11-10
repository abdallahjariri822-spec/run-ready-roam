#!/usr/bin/env node
/**
 * E2E: تسجيل دخول الإدارة والتحقق من عرض ≥ SMOKE_MIN_CARDS بطاقة في /mafia911.
 *
 * البيئة المطلوبة:
 *   E2E_URL           رابط الاستهداف (افتراضي: https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app)
 *   ADMIN_PASSWORD    كلمة مرور المسؤول (لا تُطبع أبداً)
 *   SMOKE_MIN_CARDS   الحد الأدنى للبطاقات (افتراضي 6)
 *
 * Usage:
 *   ADMIN_PASSWORD='...' node scripts/e2e-mafia911.mjs
 */
import { chromium } from "playwright";

const URL_BASE = (process.env.E2E_URL || "https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app").replace(/\/$/, "");
const MIN = Number(process.env.SMOKE_MIN_CARDS || 6);
const PASSWORD = process.env.ADMIN_PASSWORD;

if (!PASSWORD) {
  console.error("❌ ADMIN_PASSWORD غير محدد — مرّره كمتغير بيئة فقط، لا تكتبه في السطر المرئي.");
  process.exit(2);
}

const browser = await chromium.launch({ headless: true });
const context = await browser.newContext({ viewport: { width: 1280, height: 1800 } });
const page = await context.newPage();

let failed = false;
const step = (name, ok, detail = "") => {
  console.log(`${ok ? "✅" : "❌"} ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failed = true;
};

try {
  await page.goto(`${URL_BASE}/q7v2m9x-portal`, { waitUntil: "domcontentloaded", timeout: 30_000 });
  step("open portal", true, page.url());

  await page.locator("#pw").fill(PASSWORD);
  await Promise.all([
    page.waitForURL(/\/mafia911($|\?)/, { timeout: 30_000 }).catch(() => {}),
    page.locator('button[type="submit"]').click(),
  ]);
  step("submit login", /\/mafia911/.test(page.url()), page.url());

  // انتظر ظهور البطاقات أو رسالة الخطأ
  const badge = page.locator('[data-testid="version-badge"]').first();
  await badge.waitFor({ state: "attached", timeout: 20_000 }).catch(() => {});
  const buildId = await badge.getAttribute("data-build-id").catch(() => null);
  step("version badge visible", !!buildId, `build=${(buildId||"").slice(0,7)}`);

  // انتظر تحميل السجلات — قد تكون بطاقات ItemCard؛ استخدم عدة انتظارات
  await page.waitForFunction(
    () => document.querySelectorAll('[data-testid="item-card"], article[data-item-card]').length > 0
       || document.body.innerText.includes("تعذّر تحميل البطاقات")
       || document.body.innerText.includes("لا توجد نتائج"),
    { timeout: 45_000 },
  ).catch(() => {});

  const cardsCount = await page.locator('[data-testid="item-card"], article[data-item-card]').count();
  const errBanner = await page.getByText("تعذّر تحميل البطاقات").first().isVisible().catch(() => false);
  if (errBanner) step("no error banner", false, "ظهرت لوحة تعذّر التحميل");

  step(`cards >= ${MIN}`, cardsCount >= MIN, `actual=${cardsCount}`);

  await page.screenshot({ path: "/tmp/e2e-mafia911.png" }).catch(() => {});
} catch (e) {
  step("e2e exception", false, String(e?.message || e));
} finally {
  await browser.close();
}

if (failed) { console.error("\n❌ E2E فشل"); process.exit(1); }
console.log("\n✅ E2E نجح");
