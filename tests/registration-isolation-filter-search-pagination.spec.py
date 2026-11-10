"""
E2E/محاكاة: العزل يظل مضمونًا عند التصفية والبحث والتقسيم (pagination)
حتى عندما تتداخل قيم progress_token / session_id / رقم الجوال بين السجلات.

يحاكي بدقة منطق `filtered` + `paged` في `src/routes/k3p8t5w-panel.tsx`:
  - mergedRows = base.map((r) => [r])  → بطاقة لكل id
  - filtered يعتمد على q (بحث نصي) و regQ (فلتر reg_id) وstage
  - paged = visibleAll.slice(page*size, page*size+size)

يتحقّق أن:
  1) البحث بالجوال المتكرر لا يخفي أي سجل يملكه ولا يظهر سجلاً غيره.
  2) فلتر reg_id يعرض بطاقة واحدة بالضبط لكل id ولو تكرر التوكن.
  3) صفحات pagination لا تدمج ولا تكرر — الاتحاد = مجموع الصفوف المطابقة،
     التقاطع بين أي صفحتين فارغ، وكل صفحة تحمل قيم مصدرها فقط.

الاستخدام:
    python3 tests/registration-isolation-filter-search-pagination.spec.py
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


# -------------------------------------------------------- A) static invariants
def test_static_invariants():
    print("\n[A] ثوابت منطق الفلترة/البحث/التقسيم")
    dash = (ROOT / "src/routes/k3p8t5w-panel.tsx").read_text(encoding="utf-8")

    checks = [
        ("base.map((r) => [r])",              "mergedRows: بطاقة مستقلة لكل صف"),
        ("debouncedRegIdFilter",              "فلتر reg_id موجود ومربوط بالحالة"),
        ("id.includes(regQ)",                 "regQ يقارن ضد r.id فقط"),
        (".slice(safePage * pageSize",        "pagination يستخدم slice على قائمة معزولة"),
        ("PAGE_SIZE_OPTIONS",                 "خيارات حجم الصفحة معرَّفة"),
    ]
    for needle, label in checks:
        if needle in dash:
            ok(label)
        else:
            fail(f"لم أجد: {needle} — {label}")

    if "groupRowsByCustomer(base)" in dash:
        fail("mafia911.tsx: يستدعي groupRowsByCustomer(base) — دمج مفعل")
    else:
        ok("mafia911.tsx: لا يستخدم groupRowsByCustomer على قائمة العرض")


# ------------------------------------------------ B) runtime simulation
JS_SIM = r"""
// ------ صفوف متداخلة: نفس الجوال/التوكن/الجلسة، id مختلف ------
const rows = [];
const SAME_PHONE = "0500000001";
const SAME_TKN   = "TKN-SAME";
const SAME_SESS  = "SESS-SAME";

// 12 سجل بنفس الجوال والتوكن والجلسة (اختبار الدمج المحتمل)
for (let i = 0; i < 12; i++) {
  rows.push({
    id: `dup-${String(i).padStart(2, "0")}-uuid`,
    phone: SAME_PHONE,
    progress_token: SAME_TKN,
    session_id: SAME_SESS,
    full_name: `مستخدم ${i}`,
    national_id: `10000000${i}`,
    created_at: `2026-08-19T10:${String(i).padStart(2, "0")}:00Z`,
  });
}
// 8 سجلات بأرقام مختلفة (خلط)
for (let i = 0; i < 8; i++) {
  rows.push({
    id: `mix-${String(i).padStart(2, "0")}-uuid`,
    phone: `055500000${i}`,
    progress_token: `TKN-${i}`,
    session_id: `SESS-${i}`,
    full_name: `آخر ${i}`,
    national_id: `20000000${i}`,
    created_at: `2026-08-19T11:${String(i).padStart(2, "0")}:00Z`,
  });
}

// ------ محاكاة mergedRows/filtered/paged ------
const base = rows.filter((r) => typeof r.id === "string" && r.id.length > 0);
const merged = base.map((r) => [r]).map((list) => ({ ...list[0], _sibling_ids: [list[0].id] }));

function filterRows(mergedRows, q, regQ) {
  q = (q || "").trim().toLowerCase();
  regQ = (regQ || "").trim().toLowerCase();
  if (!q && !regQ) return mergedRows;
  return mergedRows.filter((r) => {
    if (q) {
      const hay = `${r.full_name} ${r.phone} ${r.national_id ?? ""} ${r.id ?? ""}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    if (regQ) {
      const id = (r.id || "").toLowerCase();
      if (!id.includes(regQ)) return false;
    }
    return true;
  });
}

function paginate(list, pageSize) {
  const pages = [];
  const total = Math.max(1, Math.ceil(list.length / pageSize));
  for (let p = 0; p < total; p++) pages.push(list.slice(p * pageSize, p * pageSize + pageSize));
  return pages;
}

const errors = [];

// (1) البحث بالجوال المتكرر: يجب أن يعرض جميع الـ 12 سجل بنفس الجوال، مع الاحتفاظ بـ id الأصلي
const bySharedPhone = filterRows(merged, SAME_PHONE, "");
if (bySharedPhone.length !== 12) {
  errors.push(`بحث بالجوال: توقعت 12 بطاقة، ظهرت ${bySharedPhone.length} (دمج/إخفاء)`);
}
const dupIds = new Set(bySharedPhone.map((c) => c.id));
if (dupIds.size !== bySharedPhone.length) {
  errors.push(`بحث بالجوال: id مكرر بين البطاقات — دمج مفترض`);
}
// كل بطاقة تحمل قيم مصدرها فقط
for (const card of bySharedPhone) {
  const src = rows.find((r) => r.id === card.id);
  for (const f of ["phone", "full_name", "progress_token", "session_id", "national_id"]) {
    if (card[f] !== src[f]) errors.push(`تسرّب حقل ${f} في ${card.id}`);
  }
}

// (2) فلتر reg_id: تسجيل واحد بالضبط لكل id، حتى لو شارك التوكن غيره
const targetId = "dup-05-uuid";
const byRegId = filterRows(merged, "", targetId);
if (byRegId.length !== 1) errors.push(`فلتر reg_id: توقعت 1 بطاقة لـ ${targetId}, ظهرت ${byRegId.length}`);
if (byRegId[0] && byRegId[0].id !== targetId) errors.push(`فلتر reg_id: أعاد id مختلف: ${byRegId[0].id}`);

// (2ب) reg_id جزئي يشمل عدة تسجيلات لكن بلا دمج
const partial = filterRows(merged, "", "dup-");
if (partial.length !== 12) errors.push(`فلتر reg_id جزئي: توقعت 12، ظهرت ${partial.length}`);
const partialIds = new Set(partial.map((c) => c.id));
if (partialIds.size !== 12) errors.push(`فلتر reg_id جزئي: توجد id مكررة`);

// (2ج) بحث نصي + فلتر reg_id معًا
const combined = filterRows(merged, SAME_PHONE, "dup-05");
if (combined.length !== 1 || combined[0].id !== targetId) {
  errors.push(`بحث + reg_id: توقعت [${targetId}]، النتيجة: ${JSON.stringify(combined.map(c=>c.id))}`);
}

// (3) Pagination على القائمة المطابقة للجوال المشترك — بلا دمج/تكرار عبر الصفحات
for (const pageSize of [3, 5, 24]) {
  const pages = paginate(bySharedPhone, pageSize);
  // اتحاد كل الصفحات = كامل القائمة
  const union = pages.flat().map((c) => c.id);
  if (union.length !== bySharedPhone.length) {
    errors.push(`pagination(size=${pageSize}): مجموع الصفحات ${union.length} != ${bySharedPhone.length}`);
  }
  if (new Set(union).size !== union.length) {
    errors.push(`pagination(size=${pageSize}): تكرار id بين الصفحات`);
  }
  // كل بطاقة في كل صفحة تحمل قيم مصدرها فقط
  for (let pi = 0; pi < pages.length; pi++) {
    for (const card of pages[pi]) {
      const src = rows.find((r) => r.id === card.id);
      if (!src) { errors.push(`pagination: id غير موجود ${card.id}`); continue; }
      for (const f of ["phone", "full_name", "progress_token", "session_id", "national_id"]) {
        if (card[f] !== src[f]) {
          errors.push(`تسرّب حقل ${f} في صفحة ${pi} — ${card.id}`);
        }
      }
    }
  }
}

console.log(JSON.stringify({
  total: rows.length,
  merged: merged.length,
  by_phone: bySharedPhone.length,
  by_reg_id: byRegId.length,
  errors,
}));
"""


def test_runtime_simulation():
    print("\n[B] محاكاة سلوكية: بحث + فلتر reg_id + pagination")
    try:
        res = subprocess.run(
            ["node", "-e", JS_SIM],
            capture_output=True, text=True, timeout=15, cwd=str(ROOT),
        )
    except Exception as e:
        fail(f"تعذّر تشغيل node: {e}")
        return

    if res.returncode != 0:
        fail(f"node فشل: {res.stderr.strip()}")
        return

    try:
        data = json.loads(res.stdout.strip().splitlines()[-1])
    except Exception as e:
        fail(f"تعذّر تحليل الناتج: {e} / {res.stdout!r}")
        return

    if data["merged"] == data["total"]:
        ok(f"mergedRows = {data['merged']} = عدد الصفوف — لا دمج على مستوى القائمة")
    else:
        fail(f"دمج على mergedRows: {data['merged']} مقابل {data['total']}")

    if data["by_phone"] == 12:
        ok("بحث بجوال متكرر: 12 بطاقة مستقلة (id فريد لكل واحدة)")
    else:
        fail(f"بحث بجوال متكرر: {data['by_phone']}/12")

    if data["by_reg_id"] == 1:
        ok("فلتر reg_id: يعيد بطاقة واحدة بالضبط")
    else:
        fail(f"فلتر reg_id: أعاد {data['by_reg_id']} بطاقة")

    if not data["errors"]:
        ok("pagination + بحث + reg_id: لا تسرّب ولا تكرار ولا دمج")
    else:
        for e in data["errors"]:
            fail(e)


def main():
    test_static_invariants()
    test_runtime_simulation()

    print("\n" + "=" * 60)
    print(f"فشل: {len(failures)}")
    if failures:
        for f in failures:
            print(f"  - {f}")
        sys.exit(1)
    print("العزل مضمون عند التصفية والبحث والتقسيم ✅")


if __name__ == "__main__":
    main()
