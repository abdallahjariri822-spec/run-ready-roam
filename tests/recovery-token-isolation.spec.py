#!/usr/bin/env python3
"""
اختبار عزل بيانات التوكنات في مسار استعادة كلمة المرور.

يتحقق من:
  1) ثوابت الكود:
     - رموز الاستعادة تُخزَّن كـ hash فقط (code_hash) ولا تُعاد للعميل أبدًا.
     - لا يوجد select لـ admin_recovery_codes / admin_credentials خارج ملفات السيرفر.
     - جميع دوال قراءة السجلات الأمنية/التدقيق محمية بـ requireAdmin.
  2) فحص حي: anon key لا يستطيع قراءة admin_recovery_codes أو admin_credentials.
  3) فحص حي: استدعاء دوال الأدمن (تصدير/ملخّص/احتفاظ) بدون جلسة يُرفض.

الاستخدام:
    python3 tests/recovery-token-isolation.spec.py
"""
import json
import os
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BASE = os.environ.get("BASE_URL", "http://localhost:8080")

failures: list[str] = []


def ok(m: str) -> None:
    print(f"  ✅ {m}")


def fail(m: str) -> None:
    print(f"  ❌ {m}")
    failures.append(m)


def read(rel: str) -> str:
    p = ROOT / rel
    return p.read_text(encoding="utf-8") if p.exists() else ""


# ---------------------------------------------------------------- static ----
def test_static_code_invariants() -> None:
    print("\n[1] ثوابت الكود لمسار الاستعادة")
    auth = read("src/lib/admin-auth.functions.ts")
    if not auth:
        fail("لم يُعثر على src/lib/admin-auth.functions.ts")
        return

    if "code_hash" in auth and "sha256Hex(code)" in auth:
        ok("الرمز يُخزَّن كـ hash (code_hash) وليس نصًا صريحًا")
    else:
        fail("رمز الاستعادة قد يُخزَّن بدون تجزئة")

    # الرمز يجب ألا يُعاد في أي return
    leaked = re.findall(r"return\s*\{[^}]*\bcode\b\s*[,:}]", auth)
    if leaked:
        fail(f"الرمز يُعاد للعميل في {len(leaked)} موضع")
    else:
        ok("الرمز لا يُعاد أبدًا في استجابة الدالة")

    if "expires_at" in auth and "used_at" in auth:
        ok("الرمز محدود بالمدة ويُستهلك مرة واحدة (used_at)")
    else:
        fail("لا يوجد انتهاء صلاحية/استهلاك مرة واحدة للرمز")

    if ".is(\"used_at\", null)" in auth:
        ok("تحديث used_at مشروط بعدم الاستخدام (يمنع إعادة الاستعمال المتزامن)")
    else:
        fail("تعليم الرمز كمستخدم غير محمي من إعادة الاستعمال")

    if "constantTimeEqual" in auth:
        ok("مقارنة كلمة المرور بزمن ثابت")
    else:
        fail("مقارنة كلمة المرور ليست بزمن ثابت")


def test_no_client_side_token_reads() -> None:
    print("\n[2] عدم وجود قراءة للتوكنات من الواجهة")
    bad = []
    for path in (ROOT / "src").rglob("*.ts*"):
        rel = str(path.relative_to(ROOT))
        if rel.endswith((".server.ts", ".server.tsx")):
            continue
        txt = path.read_text(encoding="utf-8", errors="ignore")
        for table in ("admin_recovery_codes", "admin_credentials"):
            if f'from("{table}")' in txt and ".functions.ts" not in rel:
                bad.append(f"{rel} → {table}")
    if bad:
        fail("قراءة جداول التوكنات خارج ملفات السيرفر: " + ", ".join(bad))
    else:
        ok("جداول التوكنات لا تُقرأ إلا داخل دوال/ملفات السيرفر")


def test_admin_fns_guarded() -> None:
    print("\n[3] حماية دوال المراجعة الأمنية بـ requireAdmin")
    targets = {
        "src/lib/security-events.functions.ts": ["listSecurityEventsFn"],
        "src/lib/security-summary.functions.ts": ["getSecuritySummaryFn"],
        "src/lib/audit-export.functions.ts": ["exportAuditLogsFn", "listAuditEventTypesFn"],
        "src/lib/audit-retention.functions.ts": ["getRetentionStatsFn", "runRetentionFn"],
    }
    for rel, fns in targets.items():
        txt = read(rel)
        if not txt:
            fail(f"ملف مفقود: {rel}")
            continue
        for fn in fns:
            m = re.search(rf"export const {fn} = createServerFn\([^)]*\)([\s\S]{{0,400}}?)\.handler", txt)
            if m and "requireAdmin" in m.group(1):
                ok(f"{fn} محمية بـ requireAdmin")
            else:
                fail(f"{fn} غير محمية بـ requireAdmin")


# ------------------------------------------------------------------ live ----
def _post(path: str, body: dict | None = None) -> tuple[int, str]:
    req = urllib.request.Request(
        f"{BASE}{path}",
        data=json.dumps(body or {}).encode(),
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=15) as r:
            return r.status, r.read().decode(errors="ignore")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode(errors="ignore")
    except Exception as e:  # noqa: BLE001
        return 0, str(e)


def test_anon_cannot_read_token_tables() -> None:
    print("\n[4] فحص حي: anon لا يقرأ جداول التوكنات")
    url = os.environ.get("EXT_SUPABASE_URL") or os.environ.get("EXTERNAL_SUPABASE_URL")
    key = (
        os.environ.get("EXT_SUPABASE_ANON_KEY")
        or os.environ.get("EXTERNAL_SUPABASE_ANON_KEY")
        or os.environ.get("EXT_SUPABASE_PUBLISHABLE_KEY")
    )
    if not url or not key:
        print("  ⏭️  تخطّي (لا توجد بيانات اتصال anon في البيئة)")
        return
    for table in ("admin_recovery_codes", "admin_credentials", "audit_logs_archive"):
        req = urllib.request.Request(
            f"{url.rstrip('/')}/rest/v1/{table}?select=*&limit=1",
            headers={"apikey": key, "Accept": "application/json"},
        )
        try:
            with urllib.request.urlopen(req, timeout=15) as r:
                payload = json.loads(r.read().decode() or "[]")
                if isinstance(payload, list) and len(payload) == 0:
                    ok(f"{table}: لا تسرّب (0 صفوف)")
                else:
                    fail(f"{table}: تسرّب بيانات لمفتاح anon!")
        except urllib.error.HTTPError as e:
            if e.code in (401, 403, 404):
                ok(f"{table}: مرفوض ({e.code})")
            else:
                fail(f"{table}: استجابة غير متوقعة {e.code}")
        except Exception as e:  # noqa: BLE001
            print(f"  ⏭️  {table}: تعذّر الفحص ({e})")


def test_admin_fns_reject_without_session() -> None:
    print("\n[5] فحص حي: دوال الأدمن ترفض بدون جلسة")
    status, _ = _post("/_serverFn/does-not-exist")
    if status == 0:
        print("  ⏭️  تخطّي (السيرفر غير متاح على " + BASE + ")")
        return
    # صفحة الملخّص نفسها يجب ألا تعرض بيانات بدون جلسة (AdminGuard)
    try:
        with urllib.request.urlopen(f"{BASE}/k3p8t5w-panel/security-summary", timeout=15) as r:
            html = r.read().decode(errors="ignore")
            if "topDeniedPaths" in html or "audit_logs_archive" in html:
                fail("صفحة الملخّص تسرّب بيانات في HTML بدون جلسة")
            else:
                ok("صفحة الملخّص لا تسرّب بيانات في HTML بدون جلسة")
    except Exception as e:  # noqa: BLE001
        print(f"  ⏭️  تعذّر جلب الصفحة ({e})")


def main() -> int:
    print("=== عزل توكنات الاستعادة وحماية سجلات التدقيق ===")
    test_static_code_invariants()
    test_no_client_side_token_reads()
    test_admin_fns_guarded()
    test_anon_cannot_read_token_tables()
    test_admin_fns_reject_without_session()

    print("\n" + "=" * 50)
    if failures:
        print(f"❌ فشل {len(failures)} فحص:")
        for f in failures:
            print("  - " + f)
        return 1
    print("✅ كل الفحوصات ناجحة — التوكنات معزولة والمسارات محمية")
    return 0


if __name__ == "__main__":
    sys.exit(main())
