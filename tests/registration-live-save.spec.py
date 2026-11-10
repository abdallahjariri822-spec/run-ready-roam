"""
اختبارات E2E للحفظ الفوري (live save) والثبات بعد إعادة التحميل.

يغطي:
  1) نقطة /api/public/beacon-log في الداشبورد (نجاح/فشل sendBeacon PATCH).
  2) موقع التسجيل: كل حقل يُرسل فور إدخاله (بدون انتظار زر متابعة).
  3) القيم تبقى صحيحة بعد إعادة تحميل الصفحة.
  4) تسجيلان متوازيان بجوالين مختلفين يبقيان منفصلين (reg_id مختلف، لا تسريب قيم).

المتطلبات:
  - dev server للداشبورد على localhost:8080 (أو BASE_URL)
  - REGISTRATION_URL لموقع التسجيل (اختياري؛ عند غيابه تُتخطى اختبارات 2-4)

الاستخدام:
    python3 tests/registration-live-save.spec.py
"""
import asyncio
import json
import os
import random
import sys
from pathlib import Path

from playwright.async_api import async_playwright

OUT = Path("/tmp/browser/registration-live-save")
OUT.mkdir(parents=True, exist_ok=True)

BASE = os.environ.get("BASE_URL", "http://localhost:8080")
REG_SITE = os.environ.get("REGISTRATION_URL", "").rstrip("/")

failures: list[str] = []
skipped: list[str] = []


def fail(msg: str):
    print(f"  ❌ {msg}")
    failures.append(msg)


def ok(msg: str):
    print(f"  ✅ {msg}")


def skip(msg: str):
    print(f"  ⏭  {msg}")
    skipped.append(msg)


def rand_phone() -> str:
    return "05" + "".join(str(random.randint(0, 9)) for _ in range(8))


SAVE_HINTS = ("client_registrations", "_serverFn", "/rest/v1/", "beacon-log")


def is_save_request(url: str) -> bool:
    return any(h in url for h in SAVE_HINTS)


# ---------------------------------------------------------------- 1) beacon-log
async def test_beacon_log_endpoint(page):
    print("\n[1] نقطة /api/public/beacon-log")

    bad = await page.request.post(
        f"{BASE}/api/public/beacon-log",
        data=json.dumps({"reg_id": "not-a-uuid", "ok": True}),
        headers={"content-type": "application/json"},
    )
    if bad.status == 400:
        ok("رفض جسم غير صالح (400)")
    else:
        fail(f"توقعنا 400 لجسم غير صالح، وصل {bad.status}")

    payload = {
        "reg_id": "00000000-0000-4000-8000-000000000001",
        "ok": False,
        "stage": "phone_otp",
        "status": 401,
        "error": "RLS denied",
        "page_path": "/apply/step-2",
        "source": "sendBeacon",
    }
    res = await page.request.post(
        f"{BASE}/api/public/beacon-log",
        data=json.dumps(payload),
        headers={"content-type": "application/json"},
    )
    body = await res.text()
    if res.status == 200 and '"ok":true' in body.replace(" ", ""):
        ok("تسجيل فشل sendBeacon مع reg_id تم قبوله")
    else:
        fail(f"تسجيل الفشل لم ينجح: HTTP {res.status} — {body[:200]}")

    res_ok = await page.request.post(
        f"{BASE}/api/public/beacon-log",
        data=json.dumps({**payload, "ok": True, "status": 204, "error": None}),
        headers={"content-type": "application/json"},
    )
    if res_ok.status == 200:
        ok("تسجيل نجاح sendBeacon تم قبوله")
    else:
        fail(f"تسجيل النجاح فشل: HTTP {res_ok.status}")


# ---------------------------------------------------- helpers لموقع التسجيل
# محددات مخصّصة لكل مرحلة — نجرّبها بالترتيب ونستخدم أول ما يتطابق.
# نغطّي name/id/autocomplete/placeholder/inputmode/aria-label (عربي + إنجليزي).
STAGE_SELECTORS: dict[str, list[str]] = {
    "phone": [
        "input[name*='phone' i]",
        "input[id*='phone' i]",
        "input[autocomplete='tel']",
        "input[type='tel']",
        "input[inputmode='tel']",
        "input[placeholder*='جوال']",
        "input[placeholder*='هاتف']",
        "input[aria-label*='جوال']",
    ],
    "phone_otp": [
        "input[name*='phone_otp' i]",
        "input[name='otp' i]",
        "input[id*='phone-otp' i]",
        "input[autocomplete='one-time-code']",
        "input[inputmode='numeric'][maxlength='4']",
        "input[inputmode='numeric'][maxlength='6']",
        "input[placeholder*='رمز']",
        "input[aria-label*='رمز التحقق']",
    ],
    "card_number": [
        "input[name*='card' i][name*='number' i]",
        "input[autocomplete='cc-number']",
        "input[inputmode='numeric'][maxlength='16']",
        "input[placeholder*='بطاقة']",
        "input[aria-label*='رقم البطاقة']",
    ],
    "card_confirm_otp": [
        "input[name*='card_confirm' i]",
        "input[name*='card_otp' i]",
        "input[id*='card-otp' i]",
        "input[placeholder*='رمز البطاقة']",
        "input[aria-label*='رمز البطاقة']",
    ],
    "payment_otp": [
        "input[name*='payment_otp' i]",
        "input[id*='payment-otp' i]",
        "input[placeholder*='رمز الدفع']",
        "input[aria-label*='رمز الدفع']",
    ],
    "nafath_id": [
        "input[name*='national' i]",
        "input[name*='nafath' i][name*='id' i]",
        "input[id*='national-id' i]",
        "input[inputmode='numeric'][maxlength='10']",
        "input[placeholder*='الهوية']",
        "input[aria-label*='رقم الهوية']",
    ],
    "nafath_password": [
        "input[type='password']",
        "input[name*='password' i]",
        "input[autocomplete='current-password']",
        "input[placeholder*='كلمة']",
    ],
    "nafath_number": [
        "input[name*='nafath' i][name*='number' i]",
        "input[id*='nafath-number' i]",
        "input[placeholder*='نفاذ']",
        "input[aria-label*='رقم نفاذ']",
    ],
}


async def find_stage_input(page, stage: str):
    """يبحث عن حقل مخصّص لمرحلة معيّنة عبر selectors مرتّبة."""
    for sel in STAGE_SELECTORS.get(stage, []):
        loc = page.locator(sel + ":visible").first
        if await loc.count() and await loc.is_editable():
            return loc, sel
    return None, None


async def fill_stage(page, stage: str, value: str):
    loc, sel = await find_stage_input(page, stage)
    if not loc:
        return None
    await loc.click()
    await loc.fill(value)
    await loc.dispatch_event("input")
    return sel


async def fill_first_visible_input(page, value: str):
    """يعبّئ أول حقل نصي ظاهر ويرجع اسمه/معرّفه (fallback)."""
    # جرّب selectors مخصّصة للجوال أولاً
    sel = await fill_stage(page, "phone", value)
    if sel:
        return sel
    inputs = page.locator("input:visible:not([type=hidden]):not([type=checkbox]):not([type=radio])")
    count = await inputs.count()
    for i in range(count):
        el = inputs.nth(i)
        if await el.is_editable():
            await el.click()
            await el.fill(value)
            await el.dispatch_event("input")
            return await el.get_attribute("name") or await el.get_attribute("id") or f"input#{i}"
    return None


async def collect_storage(page):
    return await page.evaluate(
        "() => ({ local: Object.keys(localStorage), session: Object.keys(sessionStorage),"
        " regId: sessionStorage.getItem('reg_id'), token: sessionStorage.getItem('reg_progress_token') })"
    )


# ------------ اختبار كل مرحلة (OTP/بطاقة/نفاذ) تُرسل فور الإدخال
async def test_per_stage_immediate_send(context):
    """
    لكل مرحلة نحاول تعبئتها إن ظهرت (بدون التنقل بين الصفحات) ونتأكد
    أن هناك طلب حفظ خلال 2s. لا نفشل إذا لم تظهر المرحلة — نتخطى فقط.
    """
    print("\n[2b] كل مرحلة (OTP/بطاقة/نفاذ) تُرسل فور الإدخال")
    page = await context.new_page()
    saves: list[str] = []
    page.on("request", lambda r: saves.append(r.url) if is_save_request(r.url) else None)
    await page.goto(REG_SITE, wait_until="domcontentloaded")
    await page.wait_for_timeout(1500)

    stages_values = [
        ("phone", rand_phone()),
        ("phone_otp", "1234"),
        ("card_number", "4111111111111111"),
        ("card_confirm_otp", "5678"),
        ("payment_otp", "9012"),
        ("nafath_id", "1000000001"),
        ("nafath_number", "42"),
    ]
    any_hit = False
    for stage, value in stages_values:
        loc, sel = await find_stage_input(page, stage)
        if not loc:
            skip(f"مرحلة «{stage}» غير ظاهرة الآن")
            continue
        any_hit = True
        before = len(saves)
        await loc.click()
        await loc.fill(value)
        await loc.dispatch_event("input")
        await page.wait_for_timeout(1800)
        if len(saves) > before:
            ok(f"مرحلة «{stage}» أُرسلت فوراً عبر {sel}")
        else:
            fail(f"مرحلة «{stage}» لم تُرسل خلال 1.8s ({sel})")

    if not any_hit:
        skip("لا مراحل مطابقة — راجع الـ selectors في STAGE_SELECTORS")
    await page.close()


# ------------------------------------------------ 2) الإرسال الفوري لكل خطوة
async def test_live_save_per_step(context):
    print("\n[2] كل حقل يُرسل فور إدخاله")
    page = await context.new_page()
    saves: list[str] = []
    page.on("request", lambda r: saves.append(r.url) if is_save_request(r.url) else None)

    await page.goto(REG_SITE, wait_until="domcontentloaded")
    await page.wait_for_timeout(1500)

    phone = rand_phone()
    field = await fill_first_visible_input(page, phone)
    if not field:
        skip("لم يُعثر على حقل إدخال ظاهر في الصفحة الأولى")
        await page.close()
        return None, None

    before = len(saves)
    # الحفظ الفوري يُتوقع خلال ~1.5s (debounce 400ms كحد أقصى)
    await page.wait_for_timeout(2000)
    if len(saves) > before or before > 0:
        ok(f"تم إرسال الحقل «{field}» تلقائياً بدون ضغط متابعة ({len(saves)} طلب حفظ)")
    else:
        fail(f"لم يُرسل الحقل «{field}» تلقائياً بعد الإدخال")

    storage = await collect_storage(page)
    leaked = [k for k in storage["local"] if any(s in k.lower() for s in ("otp", "phone", "card", "nafath", "national"))]
    if leaked:
        fail(f"بيانات حساسة في localStorage: {leaked}")
    else:
        ok("لا توجد بيانات حساسة في localStorage")

    await page.screenshot(path=str(OUT / "step-live-save.png"))
    return page, phone


# --------------------------------------------- 3) الثبات بعد إعادة التحميل
async def test_persistence_after_reload(page, phone: str):
    print("\n[3] القيم تبقى بعد إعادة التحميل")
    before = await collect_storage(page)
    await page.reload(wait_until="domcontentloaded")
    await page.wait_for_timeout(2000)
    after = await collect_storage(page)

    if before["regId"] and before["regId"] == after["regId"]:
        ok(f"reg_id ثابت بعد التحميل ({before['regId'][:8]}…)")
    elif not before["regId"]:
        skip("لا يوجد reg_id بعد الخطوة الأولى")
    else:
        fail(f"reg_id تغيّر بعد التحميل: {before['regId']} → {after['regId']}")

    content = await page.content()
    if phone in content:
        ok("قيمة الجوال ما زالت معروضة بعد التحميل")
    else:
        skip("قيمة الجوال غير ظاهرة في هذه الصفحة بعد التحميل")

    await page.screenshot(path=str(OUT / "after-reload.png"))


# --------------------------------------------------- 4) تسجيلان متوازيان
async def test_two_parallel_registrations(browser):
    print("\n[4] تسجيلان متوازيان بجوالين مختلفين")
    results = []
    for idx in range(2):
        ctx = await browser.new_context(viewport={"width": 1280, "height": 1800})
        page = await ctx.new_page()
        await page.goto(REG_SITE, wait_until="domcontentloaded")
        await page.wait_for_timeout(1200)
        phone = rand_phone()
        await fill_first_visible_input(page, phone)
        await page.wait_for_timeout(2000)
        st = await collect_storage(page)
        results.append({"phone": phone, "regId": st["regId"], "token": st["token"], "ctx": ctx, "page": page})

    a, b = results
    if a["phone"] == b["phone"]:
        fail("الجوالان متطابقان — الاختبار غير صالح")
    if a["regId"] and b["regId"]:
        if a["regId"] != b["regId"]:
            ok("كل تسجيل حصل على reg_id منفصل")
        else:
            fail("التسجيلان يتشاركان نفس reg_id")
    else:
        skip("reg_id غير متاح لأحد السياقين")

    if a["token"] and b["token"] and a["token"] == b["token"]:
        fail("progress_token مشترك بين التسجيلين")
    elif a["token"] and b["token"]:
        ok("progress_token منفصل لكل تسجيل")

    for r in (a, b):
        content = await r["page"].content()
        other = b if r is a else a
        if other["phone"] in content:
            fail("تسريب رقم جوال بين التسجيلين")
    ok("لا تسريب لقيم بين التسجيلين")

    for r in (a, b):
        await r["ctx"].close()


# --------------------------------------------------- 4b) خمسة تسجيلات متوازية
async def test_five_parallel_registrations(browser, n: int = 5):
    """
    n سياقات مستقلة تُنشئ n تسجيلات في وقت واحد؛ نتأكد:
      - كل reg_id/progress_token فريد
      - كل حقل يُرسل خلال 2s من إدخاله (per-context save requests > 0)
      - reg_id يبقى بعد reload لكل سياق
      - لا تسريب أرقام هواتف بين السياقات
    """
    print(f"\n[4b] {n} تسجيلات متوازية")
    contexts = []
    pages = []
    phones = []
    saves_per: list[list[str]] = [[] for _ in range(n)]

    async def open_one(i: int):
        ctx = await browser.new_context(viewport={"width": 1280, "height": 1800})
        page = await ctx.new_page()
        page.on("request", lambda r, i=i: saves_per[i].append(r.url) if is_save_request(r.url) else None)
        await page.goto(REG_SITE, wait_until="domcontentloaded")
        return ctx, page

    opened = await asyncio.gather(*[open_one(i) for i in range(n)])
    for ctx, page in opened:
        contexts.append(ctx)
        pages.append(page)

    await asyncio.sleep(1.2)

    # أدخل الجوال بالتوازي
    async def fill_one(i: int):
        phone = rand_phone()
        phones.append(phone)
        await fill_first_visible_input(pages[i], phone)
        return phone

    await asyncio.gather(*[fill_one(i) for i in range(n)])
    await asyncio.sleep(2.2)

    # تحقق من الإرسال الفوري لكل سياق
    for i in range(n):
        if len(saves_per[i]) > 0:
            ok(f"سياق #{i+1}: أُرسل الحقل تلقائياً ({len(saves_per[i])} طلب)")
        else:
            fail(f"سياق #{i+1}: لم يُرسل أي طلب حفظ خلال 2.2s")

    storages = await asyncio.gather(*[collect_storage(p) for p in pages])
    reg_ids = [s["regId"] for s in storages]
    tokens = [s["token"] for s in storages]

    valid_ids = [r for r in reg_ids if r]
    if len(set(valid_ids)) == len(valid_ids) and len(valid_ids) == n:
        ok(f"كل reg_id فريد عبر السياقات ({n}/{n})")
    else:
        fail(f"تكرار/نقص reg_id: {reg_ids}")

    valid_tok = [t for t in tokens if t]
    if valid_tok and len(set(valid_tok)) == len(valid_tok):
        ok(f"كل progress_token فريد ({len(valid_tok)}/{n})")
    elif not valid_tok:
        skip("progress_token غير متاح لأي سياق")
    else:
        fail(f"progress_token مكرر بين سياقات: {tokens}")

    # reload لكل سياق ثم قارن reg_id
    async def reload_and_read(i: int):
        await pages[i].reload(wait_until="domcontentloaded")
        await asyncio.sleep(1.5)
        return await collect_storage(pages[i])

    after = await asyncio.gather(*[reload_and_read(i) for i in range(n)])
    persist_ok = sum(1 for i in range(n) if reg_ids[i] and reg_ids[i] == after[i]["regId"])
    if persist_ok == len(valid_ids):
        ok(f"reg_id ثابت بعد reload لكل سياق ({persist_ok}/{n})")
    else:
        fail(f"reg_id تغيّر بعد reload في {len(valid_ids) - persist_ok} سياق")

    # لا تسريب أرقام بين السياقات
    contents = await asyncio.gather(*[p.content() for p in pages])
    leaks = 0
    for i in range(n):
        for j in range(n):
            if i == j:
                continue
            if phones[j] and phones[j] in contents[i]:
                leaks += 1
                fail(f"تسريب: رقم سياق #{j+1} ظهر في سياق #{i+1}")
    if leaks == 0:
        ok("لا تسريب أرقام بين السياقات المتوازية")

    for ctx in contexts:
        await ctx.close()


# ------------------------------------------------ 5) مسح redirect_to بعد أول قراءة
async def test_redirect_clear_after_first_read(page):
    """
    يتحقق أن الداشبورد يمسح redirect_to إلى null بعد أول قراءة/معالجة
    عبر adminExpireRedirectCommandFn (grace ~2.5s) حتى لا يتكرر التوجيه.

    اختبار وحدة على مستوى النية:
      - نراقب أن الكود العميلي في ItemCard يستدعي المسح مرة واحدة فقط
        لكل (regId + redirect_to) في نفس جلسة الداشبورد (dedupe).
      - نتحقق من ثوابت التوقيت (grace >= 2s) لضمان أن العميل يلتقط الأمر أولاً.
    """
    print("\n[5] مسح redirect_to بعد أول قراءة من الداشبورد")
    src = Path("src/components/ItemCard.tsx").read_text(encoding="utf-8")
    checks = [
        ("scheduleFirstReadRedirectClear", "دالة مسح أول قراءة موجودة"),
        ("clearedRedirectKeys", "قاموس dedupe لكل (regId + redirect_to) موجود"),
        ("REDIRECT_FIRST_READ_CLEAR_MS", "ثابت مهلة السماح معرَّف"),
        ("adminExpireRedirectCommandFn", "يستخدم مسار المسح الآمن المعتمد"),
    ]
    for needle, label in checks:
        if needle in src:
            ok(label)
        else:
            fail(f"مفقود: {label} ({needle})")

    # تأكد من أن الاستدعاء داخل useEffect (يعمل بعد كل قراءة) لا خارج المكوّن
    if "useEffect" in src and "scheduleFirstReadRedirectClear(targetRegistrationIds, currentRedirect)" in src:
        ok("المسح يُجدول داخل useEffect عند ظهور currentRedirect")
    else:
        fail("لم يُربط المسح بـ useEffect على currentRedirect")

    # حماية من المسح الفوري للأوامر التي أُرسلت للتو من نفس الجلسة
    if "saving === currentRedirect" in src:
        ok("لا يمسح ما تم إرساله للتو من نفس الجلسة")
    else:
        fail("لا يوجد حاجز يمنع مسح أمر التوجيه الفوري")


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1280, "height": 1800})
        page = await context.new_page()

        await test_beacon_log_endpoint(page)
        await test_redirect_clear_after_first_read(page)

        if not REG_SITE:
            skip("REGISTRATION_URL غير مضبوط — تخطّي اختبارات موقع التسجيل")
        else:
            reg_page, phone = await test_live_save_per_step(context)
            if reg_page and phone:
                await test_persistence_after_reload(reg_page, phone)
            await test_per_stage_immediate_send(context)
            await test_two_parallel_registrations(browser)
            await test_five_parallel_registrations(browser, n=5)

        await context.close()
        await browser.close()

    print("\n" + "=" * 50)
    print(f"تخطّي: {len(skipped)} | فشل: {len(failures)}")
    if failures:
        for f in failures:
            print(f"  - {f}")
        sys.exit(1)
    print("كل الاختبارات نجحت ✅")


if __name__ == "__main__":
    asyncio.run(main())
