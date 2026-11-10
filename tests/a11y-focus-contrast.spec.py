"""
اختبارات Playwright تلقائية للتحقق من:
  1) وجود focus ring واضح (outline >= 2px) لكل الأزرار والشارات القابلة للتركيز.
  2) نسبة تباين WCAG AA (نص عادي 4.5:1، نص كبير 3.0:1، شارات = 4.5:1)
     لكل ‎<button>‎ و[data-stage-badge] وأي عنصر يحمل صنف badge.

يفحص المصفوفة:
  - الثيمات: light / dark
  - المقاسات: mobile 390 (RTL) و desktop 1440 (RTL)

المتطلبات:
  - ADMIN_PASSWORD في env
  - dev server على localhost:8080

الاستخدام:
    python3 tests/a11y-focus-contrast.spec.py

يخرج بـ 0 إذا كل الفحوصات نجحت، 1 إن فشل أي منها.
"""
import asyncio
import json
import os
import sys
from pathlib import Path
from playwright.async_api import async_playwright, Page

OUT = Path("/tmp/browser/a11y-focus-contrast")
OUT.mkdir(parents=True, exist_ok=True)
BASE = os.environ.get("BASE_URL", "http://localhost:8080")
PW = os.environ.get("ADMIN_PASSWORD")

THEMES = ["light", "dark"]
VIEWPORTS = [("mobile", 390, 844), ("desktop", 1440, 900)]

# --------- سكربتات المتصفح ---------

# تحويل أي CSS color إلى RGB عبر إسناده لعنصر مؤقت وقراءة getComputedStyle
CONTRAST_JS = r"""
() => {
  // parse rgb/rgba/hex عبر canvas
  const c = document.createElement('canvas');
  c.width = c.height = 1;
  const ctx = c.getContext('2d');
  const toRgb = (col) => {
    try {
      ctx.clearRect(0,0,1,1);
      ctx.fillStyle = '#000';
      ctx.fillStyle = col;
      ctx.fillRect(0,0,1,1);
      const d = ctx.getImageData(0,0,1,1).data;
      return { r: d[0], g: d[1], b: d[2], a: d[3]/255 };
    } catch { return null; }
  };
  const rel = (v) => { v/=255; return v <= 0.03928 ? v/12.92 : Math.pow((v+0.055)/1.055, 2.4); };
  const lum = ({r,g,b}) => 0.2126*rel(r)+0.7152*rel(g)+0.0722*rel(b);
  const ratio = (fg, bg) => {
    const L1 = lum(fg), L2 = lum(bg);
    const [a,b] = L1 > L2 ? [L1,L2] : [L2,L1];
    return (a + 0.05) / (b + 0.05);
  };
  const effectiveBg = (el) => {
    // نستخدم elementsFromPoint لالتقاط الطبقة المرئية فعلياً خلف مركز النص
    const r = el.getBoundingClientRect();
    const x = Math.max(0, Math.min(window.innerWidth-1,  r.left + r.width/2));
    const y = Math.max(0, Math.min(window.innerHeight-1, r.top  + r.height/2));
    const stack = document.elementsFromPoint(x, y);
    // نبدأ من العنصر نفسه ثم نصعد في stack بحثاً عن أول خلفية غير شفافة
    const chain = [el, ...stack];
    let composite = null;
    for (const n of chain) {
      const cs = getComputedStyle(n);
      const rgb = toRgb(cs.backgroundColor);
      if (!rgb || rgb.a < 0.02) continue;
      if (rgb.a >= 0.98) return composite ? mix(composite, rgb) : rgb;
      composite = composite ? mix(composite, rgb) : rgb;
    }
    const pageBg = toRgb(getComputedStyle(document.body).backgroundColor) || {r:255,g:255,b:255,a:1};
    return composite ? mix(composite, pageBg) : pageBg;
  };
  const mix = (top, bottom) => {
    const a = top.a;
    return {
      r: Math.round(top.r*a + bottom.r*(1-a)),
      g: Math.round(top.g*a + bottom.g*(1-a)),
      b: Math.round(top.b*a + bottom.b*(1-a)),
      a: 1,
    };
  };

  const isVisible = (el) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return false;
    const cs = getComputedStyle(el);
    if (cs.visibility === 'hidden' || cs.display === 'none' || parseFloat(cs.opacity) < 0.1) return false;
    return true;
  };

  const getDirectText = (el) => {
    let s = '';
    for (const n of el.childNodes) if (n.nodeType === 3) s += n.textContent;
    return s.trim();
  };

  const selector = 'button, [role="button"], [data-stage-badge], .badge, [data-slot="badge"], a[href]';
  const els = Array.from(document.querySelectorAll(selector)).filter(isVisible);

  const failures = [];
  let checked = 0;

  for (const el of els) {
    const cs = getComputedStyle(el);
    // نحسب على العنصر النصي الأدنى ذي النص
    const textNodes = [el, ...el.querySelectorAll('*')].filter(n => getDirectText(n).length > 0 && isVisible(n));
    const targets = textNodes.length ? textNodes : [el];
    for (const t of targets) {
      const tcs = getComputedStyle(t);
      const fg = toRgb(tcs.color);
      const bg = effectiveBg(t);
      if (!fg || !bg) continue;
      const r = ratio(fg, bg);
      const fs = parseFloat(tcs.fontSize);
      const fw = parseInt(tcs.fontWeight, 10) || 400;
      const large = fs >= 24 || (fs >= 18.66 && fw >= 700);
      const need = large ? 3.0 : 4.5;
      checked++;
      if (r + 0.01 < need) {
        failures.push({
          ratio: Math.round(r*100)/100,
          need,
          text: (getDirectText(t) || t.innerText || '').trim().slice(0, 40),
          tag: t.tagName.toLowerCase(),
          fg: tcs.color, bg: `rgb(${bg.r},${bg.g},${bg.b})`,
          fontSize: fs,
          cls: (t.className || '').toString().slice(0, 80),
        });
      }
    }
  }
  return { checked, failures: failures.slice(0, 20), totalFailures: failures.length };
}
"""

# نستدعيه من بايثون بعد كل Tab لقياس outline على العنصر النشط الحالي
ACTIVE_RING_JS = r"""
() => {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return null;
  const cs = getComputedStyle(el);
  const outlineW = parseFloat(cs.outlineWidth) || 0;
  const outlineStyle = cs.outlineStyle;
  const boxShadow = cs.boxShadow || '';
  // shadcn ring = box-shadow بأحجام ≥ 2px
  const ringInShadow = /(?:^|,)\s*(?:inset\s+)?(?:rgba?\([^)]+\)\s+)?0px\s+0px\s+0px\s+[2-9]/.test(boxShadow) ||
                       /\b[2-9]px\b/.test(boxShadow.split(',')[0] || '');
  const hasRing = (outlineW >= 2 && outlineStyle !== 'none') || ringInShadow;
  return {
    tag: el.tagName.toLowerCase(),
    text: (el.innerText || el.getAttribute('aria-label') || '').trim().slice(0, 40),
    outline: `${outlineW}px ${outlineStyle}`,
    boxShadow: boxShadow.slice(0, 90),
    hasRing,
    role: el.getAttribute('role') || '',
    matches: el.matches('button, [role="button"], a[href], [data-stage-badge]'),
  };
}
"""


async def login(page: Page):
    await page.goto(f"{BASE}/q7v2m9x-portal", wait_until="networkidle")
    await page.locator('input[type="password"]').fill(PW)
    await page.locator('button:has-text("دخول")').click()
    await page.wait_for_url("**/k3p8t5w-panel", timeout=15000)
    await page.wait_for_timeout(2500)


async def set_theme(page: Page, theme: str):
    await page.evaluate(f"""
        localStorage.setItem('admin-theme', '{theme}');
        document.documentElement.classList.toggle('dark', '{theme}' === 'dark');
    """)
    await page.wait_for_timeout(400)


async def run_case(browser, theme: str, label: str, w: int, h: int):
    ctx = await browser.new_context(viewport={"width": w, "height": h}, locale="ar-SA")
    page = await ctx.new_page()
    await login(page)
    await set_theme(page, theme)
    await page.wait_for_timeout(500)

    shot = OUT / f"{theme}_{label}_{w}x{h}.png"
    await page.screenshot(path=str(shot))

    contrast = await page.evaluate(CONTRAST_JS)

    # Focus-ring: نمشي بـ Tab حقيقي حتى يفعّل :focus-visible
    # نبدأ من body عبر النقر خارج أي عنصر تفاعلي
    await page.evaluate("document.activeElement && document.activeElement.blur()")
    focus_failures = []
    checked = 0
    seen = set()
    for _ in range(30):
        await page.keyboard.press("Tab")
        await page.wait_for_timeout(80)
        info = await page.evaluate(ACTIVE_RING_JS)
        if not info or not info.get("matches"):
            continue
        key = f"{info['tag']}|{info['text']}"
        if key in seen:
            continue
        seen.add(key)
        checked += 1
        if not info["hasRing"]:
            focus_failures.append(info)
    focus = {"checked": checked, "failures": focus_failures}

    await ctx.close()
    return {"theme": theme, "viewport": f"{label} {w}x{h}", "contrast": contrast, "focus": focus, "shot": str(shot)}


async def main():
    if not PW:
        print("ERROR: ADMIN_PASSWORD env not set")
        return 1
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        results = []
        for theme in THEMES:
            for label, w, h in VIEWPORTS:
                print(f"\n--- {theme} / {label} {w}x{h} ---")
                r = await run_case(browser, theme, label, w, h)
                c, f = r["contrast"], r["focus"]
                print(f"  contrast: checked={c['checked']}  failures={c['totalFailures']}")
                for x in c["failures"][:5]:
                    print(f"    ratio={x['ratio']} (need {x['need']})  '{x['text']}'  fg={x['fg']} bg={x['bg']}")
                print(f"  focus-ring: checked={f['checked']}  failures={len(f['failures'])}")
                for x in f["failures"][:5]:
                    print(f"    NO-RING <{x['tag']}> '{x['text']}'  outline={x['outline']}")
                print(f"  screenshot: {r['shot']}")
                results.append(r)
        await browser.close()

        total_c = sum(r["contrast"]["totalFailures"] for r in results)
        total_f = sum(len(r["focus"]["failures"]) for r in results)
        print("\n=========================================")
        print(f"TOTAL contrast failures: {total_c}")
        print(f"TOTAL focus-ring failures: {total_f}")
        print("=========================================")
        return 0 if (total_c == 0 and total_f == 0) else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
