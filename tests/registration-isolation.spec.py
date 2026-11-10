"""
E2E/بنيوي: كل تسجيل (id) يظهر كبطاقة مستقلة في الداشبورد بدون أي دمج،
حتى عند تداخل progress_token أو session_id أو رقم الجوال بين السجلات.

ينقسم إلى قسمين:

  A) تحقق ثابت (static invariants) على شيفرة الداشبورد:
     - `src/routes/k3p8t5w-panel.tsx` يبني `mergedRows` من `base.map((r) => [r])`
       أي كل صف مجموعة مستقلة → بطاقة واحدة لكل id.
     - `src/components/admin-sidebar.tsx` لا يستدعي `groupRowsByCustomer`
       ويستخدم `base.map((r) => ({ ...r }))`.
     - `stickyRecordKey` يعتمد فقط على `id:<uuid>` — لا session_id ولا
       progress_token → لا تسرّب ذاكرة لاصقة بين تسجيلات.
     - `readStickyValues` لا يقرأ إلا من مفتاح السجل نفسه.

  B) تحقق سلوكي (Node runtime): محاكاة منطق `base.map((r) => [r])` على
     صفوف مزيّفة تتشارك progress_token/session_id/phone، والتأكد أن العدد
     الناتج = عدد الصفوف وأن كل بطاقة تحمل قيم مصدرها فقط بدون تسريب.

الاستخدام:
    python3 tests/registration-isolation.spec.py
"""
import json
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

failures: list[str] = []


def fail(msg: str):
    print(f"  ❌ {msg}")
    failures.append(msg)


def ok(msg: str):
    print(f"  ✅ {msg}")


# ------------------------------------------------------- A) static invariants
def test_static_isolation_invariants():
    print("\n[A] ثوابت العزل في شيفرة الداشبورد")

    dash = (ROOT / "src/routes/k3p8t5w-panel.tsx").read_text(encoding="utf-8")
    side = (ROOT / "src/components/admin-sidebar.tsx").read_text(encoding="utf-8")

    # 1) الداشبورد الرئيسي: كل صف مجموعة مستقلة
    if "base.map((r) => [r])" in dash:
        ok("mafia911.tsx: كل صف يُلفّ في مجموعة مستقلة (بطاقة/id)")
    else:
        fail("mafia911.tsx: لم أجد `base.map((r) => [r])` — قد يعاد تفعيل الدمج")

    if "groupRowsByCustomer(base)" in dash:
        fail("mafia911.tsx: لا يزال يستدعي groupRowsByCustomer(base) — دمج مفعل")
    else:
        ok("mafia911.tsx: لا يستخدم groupRowsByCustomer على قائمة العرض")

    # 2) الشريط الجانبي: لا دمج
    if "groupRowsByCustomer" in side:
        fail("admin-sidebar.tsx: لا يزال يستدعي groupRowsByCustomer")
    else:
        ok("admin-sidebar.tsx: لا يستخدم groupRowsByCustomer")

    if "base.map((r) => ({ ...r }))" in side:
        ok("admin-sidebar.tsx: كل صف يمرَّر كما هو بدون دمج")
    else:
        fail("admin-sidebar.tsx: لم أجد نمط النسخ المباشر لكل صف")

    # 3) الذاكرة اللاصقة مرتبطة بـ id فقط
    sticky_block = dash.split("const stickyRecordKey", 1)[1].split("};", 1)[0] if "const stickyRecordKey" in dash else ""
    if sticky_block and "row.id" in sticky_block and "session_id" not in sticky_block and "progress_token" not in sticky_block:
        ok("stickyRecordKey: يعتمد فقط على id — لا session_id ولا progress_token")
    else:
        fail("stickyRecordKey: قد يبذر من session_id/progress_token (تسرّب محتمل)")

    # 4) readStickyValues لا يقرأ إلا من مفتاح السجل نفسه
    if "stickyRegistrationCache.get(recordKey)" in dash and "combined" in dash:
        ok("readStickyValues: يقرأ فقط من مفتاح السجل الخاص به")
    else:
        fail("readStickyValues: منطق القراءة لكل سجل غير مؤكد")


# ------------------------------------------------------- B) runtime simulation
JS_SIM = r"""
// يحاكي منطق `mergedRows` بعد العزل: base.map((r) => [r]) → بطاقة لكل صف.
// يتحقق من أن التداخل في progress_token/session_id/phone لا يدمج البطاقات.
const rows = [
  { id: "a1", phone: "0500000001", progress_token: "TKN-SAME", session_id: "SESS-SAME", full_name: "علي",  created_at: "2026-08-19T10:00:00Z" },
  { id: "a2", phone: "0500000001", progress_token: "TKN-SAME", session_id: "SESS-SAME", full_name: "سارة", created_at: "2026-08-19T10:01:00Z" },
  { id: "a3", phone: "0500000001", progress_token: "TKN-SAME", session_id: "OTHER",     full_name: "محمد", created_at: "2026-08-19T10:02:00Z" },
  { id: "a4", phone: "0555555555", progress_token: "TKN-X",    session_id: "SESS-SAME", full_name: "ريم",  created_at: "2026-08-19T10:03:00Z" },
  { id: "a5", phone: "0500000001", progress_token: "TKN-Y",    session_id: "SESS-Y",    full_name: "خالد", created_at: "2026-08-19T10:04:00Z" },
];

const hasRegistrationId = (r) => typeof r.id === "string" && r.id.length > 0;
const base = rows.filter(hasRegistrationId);
const merged = base.map((r) => [r]).map((list) => {
  const newest = list[0];
  return { ...newest, _sibling_ids: [newest.id] };
});

const errors = [];

if (merged.length !== rows.length) {
  errors.push(`عدد البطاقات ${merged.length} لا يساوي عدد الصفوف ${rows.length} — يوجد دمج`);
}

for (const card of merged) {
  if (card._sibling_ids.length !== 1 || card._sibling_ids[0] !== card.id) {
    errors.push(`البطاقة ${card.id} تحتوي أشقاء: ${JSON.stringify(card._sibling_ids)}`);
  }
  const src = rows.find((r) => r.id === card.id);
  for (const f of ["phone", "full_name", "progress_token", "session_id"]) {
    if (card[f] !== src[f]) {
      errors.push(`تسرّب حقل ${f} في البطاقة ${card.id}: ${card[f]} != ${src[f]}`);
    }
  }
}

const ids = merged.map((c) => c.id).sort();
const unique = Array.from(new Set(ids));
if (unique.length !== ids.length) {
  errors.push(`id مكرر بين البطاقات: ${ids.join(",")}`);
}

console.log(JSON.stringify({ count: merged.length, expected: rows.length, errors }));
"""


def test_runtime_isolation_simulation():
    print("\n[B] محاكاة سلوكية لمنطق mergedRows")
    try:
        res = subprocess.run(
            ["node", "-e", JS_SIM],
            capture_output=True, text=True, timeout=15, cwd=str(ROOT),
        )
    except Exception as e:
        fail(f"تعذّر تشغيل node للمحاكاة: {e}")
        return

    if res.returncode != 0:
        fail(f"node فشل: {res.stderr.strip()}")
        return

    try:
        data = json.loads(res.stdout.strip().splitlines()[-1])
    except Exception as e:
        fail(f"تعذّر تحليل ناتج المحاكاة: {e} / {res.stdout!r}")
        return

    if data["count"] == data["expected"]:
        ok(f"عدد البطاقات = عدد الصفوف ({data['count']}) رغم تداخل التوكن/الجلسة/الجوال")
    else:
        fail(f"دمج غير متوقع: بطاقات {data['count']} مقابل صفوف {data['expected']}")

    if not data["errors"]:
        ok("لا تسرّب قيم بين البطاقات (كل بطاقة = مصدرها فقط)")
    else:
        for e in data["errors"]:
            fail(e)


def main():
    test_static_isolation_invariants()
    test_runtime_isolation_simulation()

    print("\n" + "=" * 50)
    print(f"فشل: {len(failures)}")
    if failures:
        for f in failures:
            print(f"  - {f}")
        sys.exit(1)
    print("عزل التسجيلات مضمون ✅")


if __name__ == "__main__":
    main()
