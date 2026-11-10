"""
Helper مشترك لاختبارات E2E: يُشغّل مولّد fixtures قبل الاختبارات
ويحذف السجلات المدرَجة بعدها تلقائيًا.

الاستخدام كـ CLI:
    python3 tests/e2e_fixtures.py setup [--state PATH]
    python3 tests/e2e_fixtures.py teardown [--state PATH]

الاستخدام كـ Context Manager داخل اختبار:
    from tests.e2e_fixtures import with_fixtures
    with with_fixtures() as state:
        ...  # الاختبار هنا

سلوك آمن:
- إذا لم تكن SUPABASE_URL و SUPABASE_SERVICE_ROLE موجودة، يتخطى الإدراج/الحذف
  ويطبع رسالة (verify فقط) — كي لا تفشل الاختبارات محليًا بدون credentials.
"""
from __future__ import annotations

import argparse
import contextlib
import os
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
GENERATOR = ROOT / "tests" / "fixtures" / "generate-overlap-registrations.py"
DEFAULT_STATE = ROOT / "tests" / "fixtures" / ".e2e-state.json"


def _has_creds() -> bool:
    return bool(os.environ.get("SUPABASE_URL")) and bool(
        os.environ.get("SUPABASE_SERVICE_ROLE") or os.environ.get("SUPABASE_SERVICE_ROLE_KEY")
    )


def setup(state: Path = DEFAULT_STATE) -> int:
    state.parent.mkdir(parents=True, exist_ok=True)
    if not _has_creds():
        print("⚠️  SUPABASE_URL/SUPABASE_SERVICE_ROLE غير متوفرين — تخطّي الإدراج (verify فقط).")
        return subprocess.call([sys.executable, str(GENERATOR), "--verify"])
    return subprocess.call(
        [sys.executable, str(GENERATOR), "--insert", "--verify", "--state", str(state)]
    )


def teardown(state: Path = DEFAULT_STATE) -> int:
    if not state.exists():
        print(f"ℹ️  لا يوجد state ({state}) — لا شيء للحذف.")
        return 0
    if not _has_creds():
        print("⚠️  لا توجد credentials — تخطّي الحذف.")
        return 0
    return subprocess.call(
        [sys.executable, str(GENERATOR), "--delete", "--state", str(state)]
    )


@contextlib.contextmanager
def with_fixtures(state: Path = DEFAULT_STATE):
    """يضمن الحذف حتى لو فشل الاختبار."""
    rc = setup(state)
    if rc != 0:
        raise RuntimeError(f"setup fixtures فشل (rc={rc})")
    try:
        yield state
    finally:
        teardown(state)


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("action", choices=["setup", "teardown"])
    ap.add_argument("--state", default=str(DEFAULT_STATE))
    args = ap.parse_args()
    state = Path(args.state)
    return setup(state) if args.action == "setup" else teardown(state)


if __name__ == "__main__":
    sys.exit(main())
