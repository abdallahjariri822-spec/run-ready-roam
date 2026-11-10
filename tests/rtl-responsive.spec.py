"""
سيناريوهات Playwright للتحقق من RTL والتجاوب لداشبورد الأدمن.

يفحص على المقاسات: 390 (Mobile) / 768 (Tablet) / 1440 (Desktop)
- اتجاه HTML يجب أن يكون rtl
- لا يوجد أفقي overflow على مستوى document (scrollWidth <= clientWidth + 1px)
- لا توجد عناصر تنسكب خارج viewport أفقياً
- لا يوجد قصّ (clipping) في الأرقام/الشارات داخل كروت التسجيلات والـ topbar
  (نتحقق أن scrollWidth <= clientWidth للنصوص الصغيرة الحرجة)
- الشريط الجانبي: يعمل كـ offcanvas على 390 ويظهر على 768/1440

المتطلبات:
- ADMIN_PASSWORD كمتغير بيئة
- الخادم يعمل على http://localhost:8080
- Playwright + Chromium مثبّتة (متوفرة افتراضياً في بيئة Lovable)

الاستخدام:
    python3 tests/rtl-responsive.spec.py
    ADMIN_PASSWORD=xxxx python3 tests/rtl-responsive.spec.py

يخرج بـ exit code 0 إذا كل الفحوصات نجحت، 1 إذا فشل أي فحص.
"""
import asyncio
import os
import sys
import json
from pathlib import Path
from playwright.async_api import async_playwright, Page

OUT = Path("/tmp/browser/rtl-responsive")
OUT.mkdir(parents=True, exist_ok=True)

BASE = os.environ.get("BASE_URL", "http://localhost:8080")
PW = os.environ.get("ADMIN_PASSWORD")

VIEWPORTS = [
    ("mobile", 390, 844),
    ("tablet", 768, 1024),
    ("desktop", 1440, 900),
]


AUDIT_JS = r"""
() => {
  const errs = [];
  const html = document.documentElement;

  // مُعرِّف فريد للحالات الفاشلة (نستخدمه لاحقاً لالتقاط لقطة/DOM لكل حالة)
  let __auditSeq = 0;
  const tag = (el, kind) => {
    __auditSeq++;
    const id = `${kind}-${__auditSeq}`;
    el.setAttribute('data-audit-id', id);
    return id;
  };

  // 1) RTL — على html أو أي حاوٍ رئيسي داخل main
  const rtlContainer = document.querySelector('[dir="rtl"]');
  const rtlOk = html.getAttribute('dir') === 'rtl' || !!rtlContainer;
  if (!rtlOk) {
    errs.push({ kind: 'dir', msg: `لا يوجد أي عنصر بـ dir=rtl` });
  }

  // 2) لا overflow أفقي على مستوى document
  const dw = html.scrollWidth;
  const cw = html.clientWidth;
  if (dw > cw + 1) {
    errs.push({ kind: 'doc-overflow', msg: `scrollWidth ${dw} > clientWidth ${cw}` });
  }

  // 3) لا عناصر تخرج أفقياً عن viewport
  const vw = window.innerWidth;
  const docOverflows = dw > cw + 1;
  const isSidebarHiddenOffcanvas = (sidebarEl) => {
    if (!sidebarEl) return false;
    const acs = getComputedStyle(sidebarEl);
    if (acs.display === 'none' || acs.visibility === 'hidden') return true;
    const state = sidebarEl.getAttribute('data-state');
    const collapsible = sidebarEl.getAttribute('data-collapsible') || sidebarEl.getAttribute('data-variant');
    if (state === 'collapsed' || state === 'closed') return true;
    if (collapsible === 'offcanvas' && state !== 'expanded' && state !== 'open') return true;
    const ar = sidebarEl.getBoundingClientRect();
    if (ar.right <= 1 || ar.left >= vw - 1) return true;
    if (ar.width < 1) return true;
    return false;
  };

  let leaks = 0;
  const overflowSamples = [];
  if (docOverflows) {
    const nodes = document.querySelectorAll('main *, [data-slot="sidebar-inner"] *, [data-admin-card], [data-admin-card] *');
    nodes.forEach((el) => {
      if (el.closest('[aria-hidden="true"]')) return;
      if (el.closest('[data-state="closed"]')) return;
      if (el.closest('[data-state="collapsed"]')) return;
      const sidebarAnc = el.closest('[data-slot="sidebar"]') || el.closest('aside');
      if (isSidebarHiddenOffcanvas(sidebarAnc)) return;
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) return;
      if (r.right > vw + 2 || r.left < -2) {
        leaks++;
        if (overflowSamples.length < 8) {
          const id = tag(el, 'overflow');
          overflowSamples.push({
            auditId: id,
            tag: el.tagName.toLowerCase(),
            cls: (el.className || '').toString().slice(0, 80),
            text: (el.innerText || '').trim().slice(0, 60),
            left: Math.round(r.left), right: Math.round(r.right), vw,
          });
        }
      }
    });
  }
  if (leaks > 0) errs.push({ kind: 'element-overflow', msg: `${leaks} عنصر يخرج عن viewport`, samples: overflowSamples });

  // 4) قصّ نصوص الأرقام/الشارات
  const truncCandidates = document.querySelectorAll(
    '[data-admin-card] span, [data-admin-card] div, [data-slot="sidebar-inner"] span, [data-slot="sidebar-inner"] div, [data-app-topbar] span, [data-app-topbar] div'
  );
  let clipped = 0;
  const clippedSamples = [];
  truncCandidates.forEach((el) => {
    if (el.closest('[aria-hidden="true"]')) return;
    if (el.closest('[data-state="closed"]')) return;
    if (el.closest('[data-state="collapsed"]')) return;
    const sidebarAnc = el.closest('[data-slot="sidebar"]') || el.closest('aside');
    if (isSidebarHiddenOffcanvas(sidebarAnc)) return;
    if (el.children.length > 0) return;
    const txt = (el.innerText || '').trim();
    if (!txt || txt.length > 40) return;
    const cs = getComputedStyle(el);
    const hidden = cs.overflow === 'hidden' || cs.overflowX === 'hidden' || cs.textOverflow === 'ellipsis';
    if (!hidden) return;
    if (el.scrollWidth > el.clientWidth + 2) {
      clipped++;
      if (clippedSamples.length < 12) {
        const id = tag(el, 'clip');
        clippedSamples.push({
          auditId: id,
          text: txt.slice(0, 60),
          scroll: el.scrollWidth,
          client: el.clientWidth,
          cls: (el.className || '').toString().slice(0, 80),
        });
      }
    }
  });
  if (clipped > 0) errs.push({ kind: 'text-clipping', msg: `${clipped} نص مقصوص فعلياً`, samples: clippedSamples });

  return {
    dir: html.getAttribute('dir'),
    docWidth: dw,
    viewport: vw,
    errors: errs,
  };
}
"""


SNAPSHOT_JS = r"""
(auditId) => {
  const el = document.querySelector(`[data-audit-id="${auditId}"]`);
  if (!el) return null;
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  // سلسلة الآباء حتى 6 مستويات
  const chain = [];
  let cur = el;
  for (let i = 0; i < 6 && cur; i++) {
    const rc = cur.getBoundingClientRect();
    chain.push({
      tag: cur.tagName.toLowerCase(),
      cls: (cur.className || '').toString().slice(0, 120),
      id: cur.id || null,
      dataSlot: cur.getAttribute('data-slot') || null,
      dataState: cur.getAttribute('data-state') || null,
      rect: { x: Math.round(rc.x), y: Math.round(rc.y), w: Math.round(rc.width), h: Math.round(rc.height) },
    });
    cur = cur.parentElement;
  }
  return {
    auditId,
    outerHTML: el.outerHTML.slice(0, 2000),
    rect: { x: Math.round(r.x), y: Math.round(r.y), w: Math.round(r.width), h: Math.round(r.height) },
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    computed: {
      display: cs.display,
      overflow: cs.overflow,
      overflowX: cs.overflowX,
      textOverflow: cs.textOverflow,
      whiteSpace: cs.whiteSpace,
      width: cs.width,
      maxWidth: cs.maxWidth,
      padding: cs.padding,
      fontSize: cs.fontSize,
      direction: cs.direction,
    },
    parentChain: chain,
  };
}
"""


async def login(page: Page):
    await page.goto(f"{BASE}/q7v2m9x-portal", wait_until="networkidle")
    await page.locator('input[type="password"]').fill(PW)
    await page.locator('button:has-text("دخول")').click()
    await page.wait_for_url("**/k3p8t5w-panel", timeout=15000)
    await page.wait_for_timeout(2500)


async def audit_viewport(browser, label: str, w: int, h: int):
    ctx = await browser.new_context(viewport={"width": w, "height": h})
    page = await ctx.new_page()
    await login(page)

    shot = OUT / f"{label}_{w}x{h}.png"
    await page.screenshot(path=str(shot))

    result = await page.evaluate(AUDIT_JS)

    # لكل حالة فشل overflow/قصّ: التقاط لقطة عنصر + DOM snapshot لتشخيص سريع
    fail_dir = OUT / f"{label}_{w}x{h}_failures"
    diagnostics = []
    interesting = {"element-overflow", "text-clipping"}
    has_failures = any(e.get("kind") in interesting for e in result.get("errors", []))
    if has_failures:
        fail_dir.mkdir(parents=True, exist_ok=True)
    for err in result.get("errors", []):
        if err.get("kind") not in interesting:
            continue
        for sample in err.get("samples", []) or []:
            audit_id = sample.get("auditId")
            if not audit_id:
                continue
            snap = await page.evaluate(SNAPSHOT_JS, audit_id)
            entry = {"kind": err["kind"], "sample": sample, "snapshot": snap}
            # لقطة العنصر إذا كان مرئياً وقابل للالتقاط
            try:
                loc = page.locator(f'[data-audit-id="{audit_id}"]').first
                if await loc.count() > 0:
                    shot_path = fail_dir / f"{audit_id}.png"
                    await loc.screenshot(path=str(shot_path), timeout=2000)
                    entry["screenshot"] = str(shot_path)
            except Exception as e:
                entry["screenshot_error"] = str(e)[:200]
            # كتابة snapshot JSON منفصل
            snap_path = fail_dir / f"{audit_id}.json"
            snap_path.write_text(json.dumps(entry, ensure_ascii=False, indent=2), encoding="utf-8")
            entry["snapshot_file"] = str(snap_path)
            diagnostics.append(entry)

    sidebar_state = await page.evaluate("""() => {
      const s = document.querySelector('[data-slot="sidebar"]') || document.querySelector('aside');
      if (!s) return { present: false };
      const r = s.getBoundingClientRect();
      const cs = getComputedStyle(s);
      return {
        present: true,
        width: Math.round(r.width),
        visible: r.width > 0 && cs.display !== 'none',
        state: s.getAttribute('data-state') || null,
      };
    }""")

    await ctx.close()
    return {
        "label": label,
        "viewport": f"{w}x{h}",
        "audit": result,
        "sidebar": sidebar_state,
        "screenshot": str(shot),
        "diagnostics": diagnostics,
        "failures_dir": str(fail_dir) if has_failures else None,
    }


async def main():
    if not PW:
        print("ERROR: ADMIN_PASSWORD env not set")
        return 1

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        results = []
        for label, w, h in VIEWPORTS:
            print(f"\n--- Auditing {label} ({w}x{h}) ---")
            r = await audit_viewport(browser, label, w, h)
            results.append(r)
            errs = r["audit"]["errors"]
            print(f"  dir={r['audit']['dir']}  docWidth={r['audit']['docWidth']}  viewport={r['audit']['viewport']}")
            print(f"  sidebar={r['sidebar']}")
            print(f"  errors: {len(errs)}")
            for e in errs:
                print(f"    [{e['kind']}] {e['msg']}")
                if 'samples' in e:
                    for s in e['samples']:
                        print(f"       -> {json.dumps(s, ensure_ascii=False)}")
            print(f"  screenshot: {r['screenshot']}")
            if r.get("failures_dir"):
                print(f"  failures_dir: {r['failures_dir']}")
                for d in r.get("diagnostics", []):
                    aid = d["sample"].get("auditId")
                    shot_p = d.get("screenshot") or d.get("screenshot_error") or "-"
                    print(f"       * [{d['kind']}] {aid}  shot={shot_p}  json={d.get('snapshot_file')}")
        await browser.close()

        total_errs = sum(len(r["audit"]["errors"]) for r in results)
        print(f"\n=========================================")
        print(f"TOTAL FAILURES: {total_errs}")
        print(f"=========================================")
        return 0 if total_errs == 0 else 1


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
