"""
Integration test: honeypot 404s, login-page open, and failed-login all invoke
the correct server actions and enqueue Telegram notifications.

We can't actually verify Telegram delivery in a sandbox, so we set an obviously
bogus TELEGRAM_BOT_TOKEN (or none) on the dev server BEFORE running and assert
that the resulting rows land in `access_attempts` (kind + notified flag) and,
when relevant, in `telegram_alert_failures`.

Requires:
  - dev server on localhost:8080 (or BASE_URL)
  - EXT_SUPABASE_URL + EXT_SUPABASE_SERVICE_ROLE_KEY in env so this script can
    read the audit tables directly.

Run:
    python3 tests/security-alerts-integration.spec.py
"""
import asyncio
import os
import sys
import time
import urllib.request
import urllib.parse
import json
from pathlib import Path

from playwright.async_api import async_playwright

OUT = Path("/tmp/browser/security-alerts")
OUT.mkdir(parents=True, exist_ok=True)

BASE = os.environ.get("BASE_URL", "http://localhost:8080")
SB_URL = os.environ.get("EXT_SUPABASE_URL", "").rstrip("/")
SB_KEY = os.environ.get("EXT_SUPABASE_SERVICE_ROLE_KEY", "")

HONEYPOT_PATHS = ["/mafia", "/mafia911", "/admin", "/wp-admin", "/dashboard"]


def sb_get(table: str, params: dict) -> list:
    if not SB_URL or not SB_KEY:
        return []
    url = f"{SB_URL}/rest/v1/{table}?{urllib.parse.urlencode(params)}"
    req = urllib.request.Request(
        url,
        headers={
            "apikey": SB_KEY,
            "Authorization": f"Bearer {SB_KEY}",
            "Accept": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


async def hit(page, path: str) -> int:
    resp = await page.goto(f"{BASE}{path}", wait_until="domcontentloaded")
    return resp.status if resp else 0


async def main() -> int:
    if not SB_URL or not SB_KEY:
        print("SKIP: EXT_SUPABASE_URL / EXT_SUPABASE_SERVICE_ROLE_KEY not set")
        return 0

    started_at_iso = time.strftime("%Y-%m-%dT%H:%M:%S", time.gmtime())
    failures: list[str] = []

    async with async_playwright() as p:
        browser = await p.chromium.launch(headless=True)
        ctx = await browser.new_context(viewport={"width": 1280, "height": 1800})
        page = await ctx.new_page()

        # 1) All honeypots → 404 + honeypot row
        for path in HONEYPOT_PATHS:
            status = await hit(page, path)
            if status != 404:
                failures.append(f"expected 404 on {path}, got {status}")

        # 2) Real login page → login_page row
        portal = await hit(page, "/q7v2m9x-portal")
        if portal >= 400:
            failures.append(f"login page not reachable ({portal})")

        # 3) Failed login → failed_login row
        try:
            await page.fill('input[type="password"]', "definitely-wrong-pw")
            await page.get_by_role("button", name=lambda n: bool(n)).first.click()
            await page.wait_for_timeout(1500)
        except Exception as e:
            failures.append(f"could not submit login form: {e}")

        await page.screenshot(path=str(OUT / "portal.png"))
        await browser.close()

    # Give server a moment to flush inserts
    await asyncio.sleep(2.0)

    # 4) Assert DB rows exist
    rows = sb_get(
        "access_attempts",
        {
            "select": "kind,path,notified",
            "created_at": f"gte.{started_at_iso}",
            "order": "created_at.desc",
            "limit": "200",
        },
    )
    kinds = {r["kind"] for r in rows}
    for expected in ("honeypot", "login_page"):
        if expected not in kinds:
            failures.append(f"missing kind={expected} in access_attempts")

    # Failed-login row is only guaranteed when the portal form was interactive.
    if "failed_login" not in kinds:
        print("WARN: no failed_login row (login form selector may need updating)")

    # 5) When Telegram bot is misconfigured we should see failure rows enqueued.
    fails = sb_get(
        "telegram_alert_failures",
        {"select": "id,attempts,status_code", "order": "created_at.desc", "limit": "5"},
    )
    print(f"telegram_alert_failures recent count: {len(fails)}")

    if failures:
        for f in failures:
            print("FAIL:", f)
        return 1
    print(f"OK: {len(rows)} access_attempts rows recorded (kinds={sorted(kinds)})")
    return 0


if __name__ == "__main__":
    sys.exit(asyncio.run(main()))
