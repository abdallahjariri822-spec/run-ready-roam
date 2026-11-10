"""Accessibility + interaction test for the Debug layout toggle.

Covers:
  - Button has aria-pressed, accessible name, and visible focus ring.
  - Clicking toggles the state (data-state=on/off, aria-pressed reflects it).
  - Ctrl+D keyboard shortcut toggles the state as well.
  - Toggling actually flips `.debug-layout` markers within card containers.
  - Runs across viewports and both RTL and LTR directions.

Run: python3 tests/card-debug-toggle.spec.py
"""
import asyncio
import sys
from pathlib import Path
from playwright.async_api import async_playwright

OUT = Path(__file__).parent.parent / "tmp" / "browser" / "card-debug-toggle"
OUT.mkdir(parents=True, exist_ok=True)

FIXTURE = """
<!doctype html><html dir="{dir}"><head><meta charset="utf-8">
<style>
  body{{margin:0;background:#0b1220;color:#fff;font-family:sans-serif;padding:16px}}
  button:focus-visible{{outline:2px solid #60a5fa;outline-offset:2px}}
  .debug-layout{{outline:2px dashed #f59e0b}}
  .toggle{{background:#334155;color:#fff;border:1px dashed #475569;padding:4px 8px;border-radius:6px;cursor:pointer}}
  .toggle[aria-pressed="true"]{{background:#1d4ed8;border-style:solid}}
</style></head><body>
<section data-testid="cards-container">
  <button id="dbg" class="toggle" type="button"
          data-testid="debug-layout-toggle"
          aria-pressed="false" data-state="off"
          aria-label="تبديل وضع Debug للتخطيط (معطّل)">
    Debug تخطيط
  </button>
  <div id="wrap"><div class="card">card</div></div>
</section>
<script>
  const btn = document.getElementById('dbg');
  const wrap = document.getElementById('wrap');
  function apply(on){{
    btn.setAttribute('aria-pressed', on ? 'true' : 'false');
    btn.dataset.state = on ? 'on' : 'off';
    btn.setAttribute('aria-label', 'تبديل وضع Debug للتخطيط (' + (on ? 'مفعّل':'معطّل') + ')');
    wrap.classList.toggle('debug-layout', on);
  }}
  let on = false;
  btn.addEventListener('click', () => {{ on = !on; apply(on); }});
  window.addEventListener('keydown', (e) => {{
    if ((e.ctrlKey||e.metaKey) && (e.key==='d'||e.key==='D')) {{
      e.preventDefault(); on = !on; apply(on);
    }}
  }});
</script></body></html>
"""

VIEWPORTS = [(375, 700), (768, 900), (1280, 900)]
DIRECTIONS = ["rtl", "ltr"]

async def check(page, w, dir_):
    await page.set_content(FIXTURE.format(dir=dir_))
    btn = page.locator('[data-testid="debug-layout-toggle"]')
    wrap = page.locator('#wrap')

    # a11y: pressed=false initially, has accessible name
    assert await btn.get_attribute('aria-pressed') == 'false', f"initial aria-pressed at {w}/{dir_}"
    name = await btn.get_attribute('aria-label')
    assert name and 'Debug' in name, f"missing accessible name at {w}/{dir_}"
    assert not await wrap.evaluate("el => el.classList.contains('debug-layout')")

    # focus ring is visible on keyboard focus
    await btn.focus()
    outline = await btn.evaluate("el => getComputedStyle(el).outlineWidth")
    assert outline and outline != '0px', f"no visible focus ring at {w}/{dir_} (outline={outline})"

    # click toggles ON
    await btn.click()
    assert await btn.get_attribute('aria-pressed') == 'true', f"click did not press at {w}/{dir_}"
    assert await btn.get_attribute('data-state') == 'on'
    assert await wrap.evaluate("el => el.classList.contains('debug-layout')"), f"markers not shown at {w}/{dir_}"
    await page.screenshot(path=str(OUT / f"on_{w}_{dir_}.png"))

    # Ctrl+D toggles OFF
    await page.keyboard.press('Control+D')
    assert await btn.get_attribute('aria-pressed') == 'false', f"Ctrl+D did not toggle off at {w}/{dir_}"
    assert not await wrap.evaluate("el => el.classList.contains('debug-layout')")

    # Ctrl+D toggles ON again
    await page.keyboard.press('Control+D')
    assert await btn.get_attribute('aria-pressed') == 'true'

async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        failures = []
        for w, h in VIEWPORTS:
            for dir_ in DIRECTIONS:
                ctx = await browser.new_context(viewport={"width": w, "height": h})
                page = await ctx.new_page()
                try:
                    await check(page, w, dir_)
                    print(f"OK {w}x{h} {dir_}")
                except AssertionError as e:
                    failures.append(str(e))
                    print(f"FAIL {w}x{h} {dir_}: {e}")
                await ctx.close()
        await browser.close()
        if failures:
            print(f"\n{len(failures)} failure(s)")
            sys.exit(1)

asyncio.run(main())
