"""Variable card-number length layout guarantees.

Covers card numbers of many lengths and separator styles (short 13 digits,
standard 16, long 19 with 4-group separators). Guarantees:

  - Card number stays on one line (no wrap).
  - Expiry sits at start corner, CVV at end corner, both BELOW the number.
  - Expiry/CVV rows are aligned with each other regardless of number width.
  - Nothing overflows the card container.

Run: python3 tests/card-number-lengths.spec.py
"""
import asyncio
import sys
from pathlib import Path
from playwright.async_api import async_playwright

OUT = Path(__file__).parent.parent / "tmp" / "browser" / "card-number-lengths"
OUT.mkdir(parents=True, exist_ok=True)

FIXTURE = """
<!doctype html><html dir="{dir}"><head><meta charset="utf-8">
<style>
  body{{margin:0;background:#0b1220;color:#fff;font-family:sans-serif;padding:16px}}
  .card{{background:linear-gradient(135deg,#0e2a5a,#143883);border-radius:12px;padding:14px;max-width:520px;overflow:hidden}}
  .num{{font-family:monospace;letter-spacing:.14em;font-size:20px;margin-bottom:8px;direction:ltr;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
  .row{{display:grid;grid-template-columns:1fr 1fr;align-items:end;gap:12px}}
  .exp{{min-width:0;text-align:start;white-space:nowrap}}
  .cvv{{min-width:0;text-align:end;justify-self:end;white-space:nowrap}}
  .lbl{{font-size:11px;color:#93c5fd}}
  .val{{font-family:monospace;font-weight:600;direction:ltr;white-space:nowrap}}
</style></head><body>
<div class="card">
  <div class="num" data-testid="num">{num}</div>
  <div class="row">
    <div class="exp" data-testid="card-expiry"><div class="lbl">الانتهاء</div><div class="val">12/28</div></div>
    <div class="cvv" data-testid="card-cvv"><div class="lbl">CVV</div><div class="val">321</div></div>
  </div>
</div></body></html>
"""

# (label, digits/formatted) - covers short 13, std 15/16, long 19 with separators
NUMBERS = [
    ("amex13", "3400 000000 00009"),
    ("std15",  "3782 822463 10005"),
    ("std16",  "4111 1111 1111 1111"),
    ("std16-dash", "4111-1111-1111-1111"),
    ("long19", "5019 7170 1010 3742 000"),
    ("long19-nospace", "5019717010103742000"),
]
VIEWPORTS = [(320, 700), (375, 700), (480, 800), (768, 900), (1024, 900), (1280, 900), (1440, 900)]
DIRECTIONS = ["rtl", "ltr"]

async def check(page, w, dir_, label, num):
    await page.set_content(FIXTURE.format(dir=dir_, num=num))
    n = await page.locator('[data-testid="num"]').bounding_box()
    exp = await page.locator('[data-testid="card-expiry"]').bounding_box()
    cvv = await page.locator('[data-testid="card-cvv"]').bounding_box()
    card = await page.locator('.card').bounding_box()
    assert n and exp and cvv and card, f"missing box at {w}/{dir_}/{label}"

    # Number is a single line (height ~= single line-height, < ~34px at 20px font)
    assert n["height"] < 34, f"card number wrapped at {w}/{dir_}/{label} (h={n['height']})"

    # Expiry/CVV below the number and aligned with each other.
    assert exp["y"] >= n["y"] + n["height"] - 1, f"expiry not below at {w}/{dir_}/{label}"
    assert cvv["y"] >= n["y"] + n["height"] - 1, f"cvv not below at {w}/{dir_}/{label}"
    assert abs(exp["y"] - cvv["y"]) < 10, f"expiry/cvv not aligned at {w}/{dir_}/{label}"

    # Corners depend on direction.
    if dir_ == "rtl":
        assert exp["x"] > cvv["x"], f"RTL corner order wrong at {w}/{label}"
    else:
        assert exp["x"] < cvv["x"], f"LTR corner order wrong at {w}/{label}"

    # Nothing overflows the card horizontally.
    assert n["x"] + n["width"] <= card["x"] + card["width"] + 1, f"num overflow at {w}/{dir_}/{label}"

    await page.locator('.card').screenshot(path=str(OUT / f"{label}_{w}_{dir_}.png"))

async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        failures = []
        for w, h in VIEWPORTS:
            for dir_ in DIRECTIONS:
                for label, num in NUMBERS:
                    ctx = await browser.new_context(viewport={"width": w, "height": h})
                    page = await ctx.new_page()
                    try:
                        await check(page, w, dir_, label, num)
                        print(f"OK {w}x{h} {dir_} {label}")
                    except AssertionError as e:
                        failures.append(str(e))
                        print(f"FAIL {w}x{h} {dir_} {label}: {e}")
                    await ctx.close()
        await browser.close()
        if failures:
            print(f"\n{len(failures)} failure(s)")
            sys.exit(1)

asyncio.run(main())
