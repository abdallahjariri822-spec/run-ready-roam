"""E2E smoke test — verifies main routes load, redirects work, and protected
routes gate correctly. Runs against http://localhost:8080.

Handles LOVABLE_BROWSER_AUTH_STATUS gracefully:
  - injected → restores Supabase session and checks authed dashboard content
  - signed_out / no_supabase / external_unmanaged → skips the authed assertion
"""

import asyncio
import json
import os
import sys
from pathlib import Path
from playwright.async_api import async_playwright

BASE = "http://localhost:8080"
SCREENSHOTS = Path(__file__).parent / "screenshots" / "routes-smoke"
SCREENSHOTS.mkdir(parents=True, exist_ok=True)

FAILURES: list[str] = []


def check(cond: bool, msg: str) -> None:
    if cond:
        print(f"  ✓ {msg}")
    else:
        print(f"  ✗ {msg}")
        FAILURES.append(msg)


async def restore_supabase_session(page, context) -> bool:
    status = os.environ.get("LOVABLE_BROWSER_AUTH_STATUS", "no_supabase")
    if status != "injected":
        print(f"[auth] status={status} — skipping session restore")
        return False
    storage_key = os.environ.get("LOVABLE_BROWSER_SUPABASE_STORAGE_KEY")
    session_json = os.environ.get("LOVABLE_BROWSER_SUPABASE_SESSION_JSON")
    cookies_json = os.environ.get("LOVABLE_BROWSER_SUPABASE_COOKIES_JSON")
    if cookies_json:
        cookies = json.loads(cookies_json)
        for c in cookies:
            c["url"] = BASE
        await context.add_cookies(cookies)
    await page.goto(BASE, wait_until="domcontentloaded")
    if storage_key and session_json:
        await page.evaluate(
            f"window.localStorage.setItem({json.dumps(storage_key)}, {json.dumps(session_json)})"
        )
    return True


async def main() -> int:
    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        context = await browser.new_context(viewport={"width": 1280, "height": 1800})
        page = await context.new_page()

        # 1) Root redirects toward the admin dashboard family.
        print("\n[1] GET /  → expect redirect to /dashboard or /mafia911")
        await page.goto(f"{BASE}/", wait_until="domcontentloaded")
        await page.wait_for_timeout(400)
        url = page.url
        check(
            "/dashboard" in url or "/mafia911" in url or "/auth" in url,
            f"root routed to dashboard/mafia911/auth (got {url})",
        )
        await page.screenshot(path=str(SCREENSHOTS / "1_root.png"))

        # 2) Honeypot path must 404.
        print("\n[2] GET /k3p8t5w-panel  → expect 404")
        resp = await page.goto(f"{BASE}/k3p8t5w-panel", wait_until="domcontentloaded")
        status = resp.status if resp else 0
        check(status == 404, f"honeypot returns 404 (got {status})")
        await page.screenshot(path=str(SCREENSHOTS / "2_honeypot.png"))

        # 3) Unauth /dashboard → redirected to /auth or shows sign-in.
        print("\n[3] GET /dashboard unauthenticated  → expect /auth gate")
        # Clear any state before this probe.
        await context.clear_cookies()
        await page.goto(f"{BASE}/dashboard", wait_until="domcontentloaded")
        await page.wait_for_timeout(600)
        url = page.url
        body_text = (await page.locator("body").inner_text())[:400].lower()
        gated = (
            "/auth" in url
            or "/mafia911" in url
            or "sign in" in body_text
            or "تسجيل الدخول" in body_text
            or "دخول" in body_text
        )
        check(gated, f"protected /dashboard is gated (url={url})")
        await page.screenshot(path=str(SCREENSHOTS / "3_dashboard_unauth.png"))

        # 4) Authed dashboard — only if a session can be injected.
        print("\n[4] GET /dashboard authenticated  → expect dashboard-content")
        authed = await restore_supabase_session(page, context)
        if authed:
            errors: list[str] = []
            page.on(
                "pageerror",
                lambda e: errors.append(str(e)),
            )
            await page.goto(f"{BASE}/dashboard", wait_until="domcontentloaded")
            try:
                await page.wait_for_selector(
                    '[data-testid="dashboard-content"]', timeout=8000
                )
                check(True, "dashboard-content rendered")
            except Exception as e:
                check(False, f"dashboard-content missing: {e}")
            await page.screenshot(path=str(SCREENSHOTS / "4_dashboard_authed.png"))
            check(len(errors) == 0, f"no page errors on /dashboard (got {errors[:2]})")

            for sub in ("health", "db-source", "security-events", "errors"):
                print(f"\n[4.{sub}] GET /dashboard/{sub}")
                sub_errors: list[str] = []
                page.on("pageerror", lambda e, s=sub_errors: s.append(str(e)))
                resp = await page.goto(
                    f"{BASE}/dashboard/{sub}", wait_until="domcontentloaded"
                )
                status = resp.status if resp else 0
                check(status < 500, f"/dashboard/{sub} status<500 (got {status})")
                await page.screenshot(path=str(SCREENSHOTS / f"4_{sub}.png"))
        else:
            print("  ⚠ skipping authed checks (no injected session)")

        await browser.close()

    print("\n" + "=" * 60)
    if FAILURES:
        print(f"FAILED: {len(FAILURES)} assertion(s)")
        for f in FAILURES:
            print(f"  - {f}")
        return 1
    print("PASSED: routes smoke")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
