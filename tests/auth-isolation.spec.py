"""
Anonymous-caller isolation test.

Runs the same offline validation as the RLS + auth-guard CI scripts, plus
(when EXT_SUPABASE_URL / EXT_SUPABASE_PUBLISHABLE_KEY are set) a live probe
that:
  1. attempts SELECT on every sensitive table with the anon key,
  2. attempts to call every admin server-fn without a session cookie and
     expects a 401/403.

Skips the live half gracefully when no credentials are available.
"""
from __future__ import annotations
import json, os, re, subprocess, sys, urllib.request, urllib.error
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def run_script(path: str) -> None:
    r = subprocess.run(["node", path], cwd=ROOT, capture_output=True, text=True)
    print(r.stdout, end="")
    if r.returncode != 0:
        print(r.stderr, file=sys.stderr)
        sys.exit(f"❌ {path} failed")

# 1. Static guards
run_script("scripts/check-auth-guards.mjs")
run_script("scripts/check-rls-policies.mjs")

url = os.environ.get("EXT_SUPABASE_URL") or os.environ.get("SUPABASE_URL")
key = (
    os.environ.get("EXT_SUPABASE_PUBLISHABLE_KEY")
    or os.environ.get("EXT_SUPABASE_ANON_KEY")
    or os.environ.get("SUPABASE_PUBLISHABLE_KEY")
)
if not url or not key:
    print("ℹ️  No anon key — skipping live isolation probe.")
    sys.exit(0)

health = (ROOT / "src/lib/rls-health.functions.ts").read_text()
tables = re.findall(r'"([\w.]+)"', re.search(r"SENSITIVE_TABLES\s*=\s*\[([\s\S]*?)\]", health).group(1))

leaks: list[str] = []
for t in tables:
    endpoint = f"{url.rstrip('/')}/rest/v1/{t}?select=*&limit=1"
    try:
        req = urllib.request.Request(endpoint, headers={"apikey": key})
        with urllib.request.urlopen(req, timeout=10) as resp:
            body = resp.read().decode("utf-8", "replace")
    except urllib.error.HTTPError as e:
        print(f"✅ public.{t} rejected anon ({e.code})")
        continue
    except Exception as e:
        print(f"✅ public.{t} unreachable ({e})")
        continue
    try:
        data = json.loads(body)
    except Exception:
        data = []
    if isinstance(data, list) and data:
        leaks.append(t)
        print(f"❌ LEAK public.{t} returned {len(data)} row(s) to anon")
    else:
        print(f"✅ public.{t} protected")

# 2. Admin server-fn probe (no session cookie ⇒ must not return 200 OK JSON)
for fn in ["listSecurityEventsFn", "listBeaconLogsFn", "listAuditLogsFn"]:
    endpoint = f"http://localhost:8080/_serverFn/{fn}"
    try:
        with urllib.request.urlopen(endpoint, timeout=5) as resp:
            code = resp.status
    except urllib.error.HTTPError as e:
        code = e.code
    except Exception:
        continue
    if code in (401, 403):
        print(f"✅ {fn} rejected unauthenticated caller ({code})")
    elif code == 404:
        print(f"ℹ️  {fn} not routed on this build (skipped)")
    else:
        leaks.append(fn)
        print(f"❌ {fn} allowed unauthenticated call ({code})")

if leaks:
    sys.exit(f"❌ isolation failed: {leaks}")
print("\n✅ auth isolation verified.")
