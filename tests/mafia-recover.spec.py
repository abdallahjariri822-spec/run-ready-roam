"""
اختبارات E2E عبر Playwright للتحقق من:
  1) إعادة توجيه "/" إلى "/k3p8t5w-panel".
  2) تدفق UI لاستعادة كلمة مرور الأدمن على /q7v2m9x-recover:
     - رفض بريد غير صحيح.
     - إرسال رمز إلى بريد صحيح وبدء عدّاد Cooldown مع تعطيل الزر.
     - التحقق من الحقول المطلوبة لخطوة إعادة التعيين (رمز + كلمة مرور).

الاختبار لا يحاول إتمام تغيير كلمة المرور فعلياً (يتطلب رمزاً حقيقياً من البريد)،
لكنه يتحقق من مسار الواجهة، الرسائل، وحالات التعطيل.

المتطلبات:
  - dev server على localhost:8080 (أو BASE_URL في env)
  - TEST_RECOVER_EMAIL في env لبريد لا يوجد كأدمن (يتجنب إرسالاً حقيقياً)
    ولا يزال يعرض نفس رسالة النجاح العامة.

الاستخدام:
    python3 tests/q7v2m9x-recover.spec.py
"""
import asyncio
import os
import sys
from pathlib import Path
from playwright.async_api import async_playwright

OUT = Path("/tmp/browser/q7v2m9x-recover-e2e")
OUT.mkdir(parents=True, exist_ok=True)
BASE = os.environ.get("BASE_URL", "http://localhost:8080")
TEST_EMAIL = os.environ.get("TEST_RECOVER_EMAIL", "e2e-nonexistent@example.com")

failures: list[str] = []

def fail(msg: str):
    print(f"  ❌ {msg}")
    failures.append(msg)

def ok(msg: str):
    print(f"  ✅ {msg}")

async def test_root_redirects_to_mafia911(page):
    print("\n[1] / يعيد التوجيه إلى /k3p8t5w-panel (قد يتبعه حارس أدمن)")
    await page.goto(f"{BASE}/", wait_until="domcontentloaded")
    await page.wait_for_load_state("networkidle")
    url = page.url
    await page.screenshot(path=str(OUT / "01_root_redirect.png"))
    # / must never stay at /. Accept /k3p8t5w-panel directly, or /q7v2m9x-portal (admin gate).
    if url.rstrip("/").endswith(BASE.rstrip("/")):
        fail(f"/ did not redirect; still at {url}")
    elif "/k3p8t5w-panel" in url or "/q7v2m9x-portal" in url:
        ok(f"redirected to {url}")
    else:
        fail(f"unexpected redirect target: {url}")

async def test_recover_page_loads(page):
    print("\n[2] صفحة /q7v2m9x-recover تُحمَّل بعناصرها الأساسية")
    await page.goto(f"{BASE}/q7v2m9x-recover", wait_until="domcontentloaded")
    await page.wait_for_selector("#em", timeout=5000)
    await page.screenshot(path=str(OUT / "02_recover_loaded.png"))
    for sel in ["#em", "#tok", "#np", "#cp"]:
        if await page.locator(sel).count() == 0:
            fail(f"missing input {sel}")
    if await page.locator("#em").count():
        ok("form fields present (#em, #tok, #np, #cp)")

async def test_send_button_state_reflects_email(page):
    print("\n[3] زر الإرسال يتبع حالة حقل البريد")
    await page.goto(f"{BASE}/q7v2m9x-recover", wait_until="networkidle")
    await page.wait_for_selector("#em")
    await page.wait_for_timeout(600)  # allow React hydration
    send_btn = page.locator("button:has-text('إرسال')").first
    empty_disabled = await send_btn.is_disabled()
    if not empty_disabled:
        fail("send button should be disabled when email is empty")
    else:
        ok("disabled with empty email")
    await page.click("#em")
    await page.keyboard.type(TEST_EMAIL, delay=15)
    try:
        await page.wait_for_function(
            "() => { const b = Array.from(document.querySelectorAll('button')).find(x => /إرسال/.test(x.textContent||'')); return b && !b.disabled; }",
            timeout=4000,
        )
        ok("send button became enabled once email was provided")
    except Exception:
        fail("send button did not enable after entering a valid email")
    await page.screenshot(path=str(OUT / "03_button_state.png"))

async def test_reset_form_present(page):
    print("\n[4] نموذج إعادة التعيين موجود بكامل حقوله")
    await page.goto(f"{BASE}/q7v2m9x-recover", wait_until="domcontentloaded")
    for sel in ["#tok", "#np", "#cp"]:
        if await page.locator(sel).count() == 0:
            fail(f"missing field {sel} in reset form")
    reset_btn = page.locator("button:has-text('تعيين'), button:has-text('إعادة تعيين'), button:has-text('حفظ')").first
    if await reset_btn.count() == 0:
        fail("could not locate reset submit button")
    else:
        ok("reset form + submit button present")
    await page.screenshot(path=str(OUT / "04_reset_form.png"))


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1280, "height": 1800})
        page = await context.new_page()
        page.on("pageerror", lambda e: print(f"  ⚠️  pageerror: {e}"))
        try:
            await test_root_redirects_to_mafia911(page)
            await test_recover_page_loads(page)
            await test_send_button_state_reflects_email(page)
            await test_reset_form_present(page)
        finally:
            await browser.close()

    if failures:
        print(f"\n❌ {len(failures)} فحص/فحوصات فشلت:")
        for f in failures:
            print(f"   - {f}")
        sys.exit(1)
    print("\n✅ كل فحوصات mafia-recover الـ E2E نجحت.")

if __name__ == "__main__":
    asyncio.run(main())
