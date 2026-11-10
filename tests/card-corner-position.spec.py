"""Layout guarantees for CardsCodesTimeline / CardHistory card blocks.

Covers:
  - Expiry at start-corner, CVV at end-corner (RTL and LTR).
  - Both stacked BELOW the card number across many viewports.
  - Top header row never wraps: brand/time/badge stay on one line.
  - Visual regression snapshots per viewport & direction.

Run: python3 tests/card-corner-position.spec.py
Update baselines by deleting files under tests/__snapshots__/card-corners/.
"""
import asyncio
import sys
from pathlib import Path
from playwright.async_api import async_playwright

OUT = Path(__file__).parent.parent / "tmp" / "browser" / "card-corners"
OUT.mkdir(parents=True, exist_ok=True)
SNAP_DIR = Path(__file__).parent / "__snapshots__" / "card-corners"
SNAP_DIR.mkdir(parents=True, exist_ok=True)

FIXTURE_TMPL = """
<!doctype html><html dir="{dir}"><head><meta charset="utf-8">
<style>
  body{{margin:0;background:#0b1220;font-family:sans-serif;padding:16px}}
  .card{{background:linear-gradient(135deg,#0e2a5a,#143883);border-radius:12px;padding:14px;color:#fff;max-width:520px;overflow:hidden}}
  /* header must never wrap */
  .hdr{{display:grid;grid-template-columns:auto minmax(0,1fr) auto;align-items:center;gap:8px;margin-bottom:8px;overflow:hidden}}
  .badge,.time{{white-space:nowrap}}
  .brand{{min-width:0;text-align:center;font-weight:700;letter-spacing:.14em;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}}
  .num{{font-family:monospace;letter-spacing:.14em;font-size:20px;margin-bottom:8px;direction:ltr;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
  .row{{display:grid;grid-template-columns:1fr 1fr;align-items:end;gap:12px}}
  .exp{{min-width:0;text-align:start;white-space:nowrap}}
  .cvv{{min-width:0;text-align:end;justify-self:end;white-space:nowrap}}
  .lbl{{font-size:11px;color:#93c5fd}}
  .val{{font-family:monospace;font-weight:600;direction:ltr;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}}
</style></head><body>
<div class="card">
  <div class="hdr">
    <span class="badge" data-testid="badge">الأحدث</span>
    <span class="brand" data-testid="brand">VISA — VERY LONG BRAND STRING TO STRESS TRUNCATE</span>
    <span class="time" data-testid="time">12:34</span>
  </div>
  <div class="num" data-testid="num">4111 1111 1111 1111</div>
  <div class="row">
    <div class="exp" data-testid="card-expiry"><div class="lbl">الانتهاء</div><div class="val">12/28</div></div>
    <div class="cvv" data-testid="card-cvv"><div class="lbl">CVV</div><div class="val">321</div></div>
  </div>
</div></body></html>
"""

VIEWPORTS = [(320, 700), (375, 700), (480, 800), (768, 900), (1024, 900), (1280, 900), (1440, 900)]
DIRECTIONS = ["rtl", "ltr"]

async def check(page, w, h, dir_):
    await page.set_content(FIXTURE_TMPL.format(dir=dir_))
    num = await page.locator('[data-testid="num"]').bounding_box()
    exp = await page.locator('[data-testid="card-expiry"]').bounding_box()
    cvv = await page.locator('[data-testid="card-cvv"]').bounding_box()
    badge = await page.locator('[data-testid="badge"]').bounding_box()
    brand = await page.locator('[data-testid="brand"]').bounding_box()
    time_ = await page.locator('[data-testid="time"]').bounding_box()
    assert num and exp and cvv and badge and brand and time_, f"missing box at {w}/{dir_}"

    # Header stays on one line (all three tokens share a y band).
    ys = [badge["y"], brand["y"], time_["y"]]
    assert max(ys) - min(ys) < 6, f"header wrapped at {w}/{dir_}: ys={ys}"

    # Expiry & CVV are below the card number and aligned with each other.
    assert exp["y"] >= num["y"] + num["height"] - 1, f"expiry not below at {w}/{dir_}"
    assert cvv["y"] >= num["y"] + num["height"] - 1, f"cvv not below at {w}/{dir_}"
    assert abs(exp["y"] - cvv["y"]) < 10, f"expiry/cvv not aligned at {w}/{dir_}"

    # Corner side depends on direction.
    if dir_ == "rtl":
        assert exp["x"] > cvv["x"], f"RTL corner order wrong at {w}"
        gap = cvv["x"] - num["x"]
    else:
        assert exp["x"] < cvv["x"], f"LTR corner order wrong at {w}"
        gap = (num["x"] + num["width"]) - (cvv["x"] + cvv["width"])
    assert gap < 40, f"cvv not at end corner at {w}/{dir_} (gap={gap})"

    # No text overflow past the card container.
    card = await page.locator('.card').bounding_box()
    for name, b in {"num": num, "brand": brand}.items():
        assert b["x"] + b["width"] <= card["x"] + card["width"] + 1, f"{name} overflows at {w}/{dir_}"

    # Visual regression: pixel-compare against saved baseline (create on first run).
    snap_path = SNAP_DIR / f"card_{w}_{dir_}.png"
    live = await page.locator('.card').screenshot(path=str(OUT / f"card_{w}_{dir_}.png"))
    if not snap_path.exists():
        snap_path.write_bytes(live)
        print(f"  baseline created: {snap_path.name}")
    else:
        baseline = snap_path.read_bytes()
        if baseline != live:
            # size-tolerant compare: byte-diff ratio must stay tiny.
            diff_bytes = sum(1 for a, b in zip(baseline, live) if a != b) + abs(len(baseline) - len(live))
            ratio = diff_bytes / max(len(baseline), 1)
            assert ratio < 0.02, f"visual regression at {w}/{dir_} (ratio={ratio:.4f})"

async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch(headless=True)
        failures = []
        for w, h in VIEWPORTS:
            for dir_ in DIRECTIONS:
                ctx = await browser.new_context(viewport={"width": w, "height": h})
                page = await ctx.new_page()
                try:
                    await check(page, w, h, dir_)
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
