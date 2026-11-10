"""
E2E/بنيوي: عدد البطاقات في واجهة /k3p8t5w-panel يطابق عدد السجلات بالضبط،
حتى بعد إعادة تحميل الصفحة (لا زيادة ولا نقصان ولا تكرار).

القسمان:

  A) ثوابت شيفرة (Static):
     - `src/routes/k3p8t5w-panel.tsx` يبني `mergedRows` من `base.map((r) => [r])`
       أي بطاقة واحدة لكل صف/id — لا دمج.
     - يعرض `mergedRows` مباشرة في الشبكة بدون تجميع إضافي (لا groupBy
       على قائمة العرض النهائية).

  B) محاكاة سلوكية (Runtime):
     - نُنشئ 25 صفًا لكل منها id فريد وبعضها يتقاسم progress_token/session_id/phone.
     - نمرّ عبر نفس التحويلات: تصفية hasRegistrationId → base.map((r)=>[r]) →
       بطاقات. نحسب العدد ونقارنه بعدد السجلات.
     - نحاكي «إعادة تحميل» بإعادة تنفيذ التحويل من الصفر مرتين متتاليتين
       ونتأكد أن العدد ومجموعة الـ id ثابتان في كلا التنفيذين.
     - نتأكد أن مجموعة الـ id في البطاقات = مجموعة الـ id في المصدر (تعادل مجموعات).

الاستخدام:
    python3 tests/registration-card-count.spec.py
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


# ---------------------------------------------------------- A) static invariants
def test_static_invariants():
    print("\n[A] ثوابت الشيفرة: بطاقة واحدة لكل سجل")
    dash = (ROOT / "src/routes/k3p8t5w-panel.tsx").read_text(encoding="utf-8")

    if "base.map((r) => [r])" in dash:
        ok("mergedRows: كل صف مغلَّف في مجموعة مستقلة (بطاقة/id)")
    else:
        fail("mergedRows: لم أجد `base.map((r) => [r])` — قد يُعاد تفعيل الدمج")

    if "groupRowsByCustomer(base)" in dash:
        fail("mafia911.tsx: لا يزال يستدعي groupRowsByCustomer على قائمة العرض")
    else:
        ok("mafia911.tsx: لا استدعاء لـ groupRowsByCustomer على قائمة العرض")


# --------------------------------------------------------- B) runtime simulation
JS_SIM = r"""
// نبني 25 صفًا: بعضها يتقاسم progress_token/session_id/phone،
// ونتأكد أن عدد البطاقات = عدد الصفوف مرتين (محاكاة إعادة التحميل).
function makeRows(n) {
  const rows = [];
  for (let i = 0; i < n; i++) {
    rows.push({
      id: "reg-" + i.toString().padStart(3, "0"),
      phone: i % 4 === 0 ? "0500000001" : "05" + (10000000 + i),
      progress_token: i % 3 === 0 ? "TKN-SHARED" : "TKN-" + i,
      session_id: i % 5 === 0 ? "SESS-SHARED" : "SESS-" + i,
      full_name: "user-" + i,
      created_at: new Date(1700000000000 + i * 60000).toISOString(),
    });
  }
  return rows;
}

const hasRegistrationId = (r) => typeof r.id === "string" && r.id.length > 0;

function render(rows) {
  const base = rows.filter(hasRegistrationId);
  return base.map((r) => [r]).map((list) => ({ ...list[0], _sibling_ids: [list[0].id] }));
}

const rows = makeRows(25);

// تشغيل أول: تحميل الصفحة أول مرة
const first = render(rows);
// تشغيل ثانٍ: محاكاة إعادة تحميل الصفحة (نفس المصدر، تحويلات من الصفر)
const second = render(rows.slice());

const errors = [];

if (first.length !== rows.length) {
  errors.push(`تحميل 1: بطاقات ${first.length} != سجلات ${rows.length}`);
}
if (second.length !== rows.length) {
  errors.push(`تحميل 2 (إعادة): بطاقات ${second.length} != سجلات ${rows.length}`);
}

const idsSource = rows.map((r) => r.id).sort();
const idsFirst = first.map((c) => c.id).sort();
const idsSecond = second.map((c) => c.id).sort();

if (JSON.stringify(idsFirst) !== JSON.stringify(idsSource)) {
  errors.push("تحميل 1: مجموعة id في البطاقات لا تطابق مجموعة id في السجلات");
}
if (JSON.stringify(idsSecond) !== JSON.stringify(idsSource)) {
  errors.push("تحميل 2: مجموعة id في البطاقات لا تطابق مجموعة id في السجلات");
}
if (JSON.stringify(idsFirst) !== JSON.stringify(idsSecond)) {
  errors.push("عدم ثبات بين التحميلين: مجموعة id تغيّرت");
}

const dupFirst = idsFirst.length !== new Set(idsFirst).size;
const dupSecond = idsSecond.length !== new Set(idsSecond).size;
if (dupFirst) errors.push("تحميل 1: id مكرر بين البطاقات");
if (dupSecond) errors.push("تحميل 2: id مكرر بين البطاقات");

for (const c of first) {
  if (c._sibling_ids.length !== 1 || c._sibling_ids[0] !== c.id) {
    errors.push(`بطاقة ${c.id} تحمل أشقاء غير متوقعة: ${JSON.stringify(c._sibling_ids)}`);
    break;
  }
}

console.log(JSON.stringify({
  expected: rows.length,
  first: first.length,
  second: second.length,
  errors,
}));
"""


def test_runtime_card_count():
    print("\n[B] محاكاة: عدد البطاقات = عدد السجلات (مرتين متتاليتين)")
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

    if data["first"] == data["expected"]:
        ok(f"تحميل أول: عدد البطاقات = عدد السجلات ({data['first']})")
    else:
        fail(f"تحميل أول: {data['first']} != {data['expected']}")

    if data["second"] == data["expected"]:
        ok(f"إعادة تحميل: عدد البطاقات = عدد السجلات ({data['second']})")
    else:
        fail(f"إعادة تحميل: {data['second']} != {data['expected']}")

    if not data["errors"]:
        ok("لا تكرار ولا فقدان ولا تسرّب بين البطاقات")
    else:
        for e in data["errors"]:
            fail(e)


def main():
    test_static_invariants()
    test_runtime_card_count()

    print("\n" + "=" * 50)
    print(f"فشل: {len(failures)}")
    if failures:
        for f in failures:
            print(f"  - {f}")
        sys.exit(1)
    print("عدد البطاقات مطابق لعدد السجلات بعد إعادة التحميل ✅")


if __name__ == "__main__":
    main()
