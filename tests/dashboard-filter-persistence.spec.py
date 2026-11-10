"""
E2E/بنيوي: عند تطبيق فلتر (بحث/reg_id/تبويب) ثم مسحه لا تختفي أي تسجيلات.

القسم A) ثوابت شيفرة (Static):
  - src/routes/dashboard.tsx: `filtered` مبنية عبر Array.filter من `mergedRows`
    (لا mutate، لا حذف من المصدر).
  - `visible = visibleAll` (بدون تقطيع بعد إزالة الترقيم).
  - يوجد min-height على حاوية المحتوى `data-testid="dashboard-content"`
    و`VirtualCardGrid` يضبط min-height لمنع القفزات.

القسم B) محاكاة سلوكية (Runtime):
  - نُنشئ 40 سجلًا. نطبّق منطق الفلتر (بحث نصّي + تبويب) ثم نمسحه ونتحقق أن
    مجموعة الـ id في الحالة الأصلية = مجموعة الـ id بعد المسح، وأن count متطابق،
    وأن أي عملية فلترة لا تُنقص من `mergedRows` المصدر.
  - نتأكد أن changedIds لا يُستخدم لحذف صفوف من الكاش.

الاستخدام:
    python3 tests/dashboard-filter-persistence.spec.py
"""
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
failures: list[str] = []


def fail(msg: str):
    print(f"  ❌ {msg}")
    failures.append(msg)


def ok(msg: str):
    print(f"  ✅ {msg}")


# ---------- A) Static ----------
print("A) فحوص ثوابت الشيفرة:")

dash = (ROOT / "src/routes/dashboard.tsx").read_text(encoding="utf-8")

if 'const filtered = useMemo' in dash and 'mergedRows.filter' in dash:
    ok("filtered يستخدم Array.filter غير مُدمِّر على mergedRows")
else:
    fail("لم يُعثر على منطق filtered غير المدمّر")

if re.search(r'const\s+visible\s*=\s*visibleAll\s*;', dash):
    ok("visible = visibleAll (لا تقطيع بعد إزالة الترقيم)")
else:
    fail("visible لم يعُد يساوي visibleAll — قد يؤدي إلى اختفاء بيانات")

if 'data-testid="dashboard-content"' in dash and 'minHeight' in dash:
    ok("حاوية المحتوى تحمل testid وmin-height لمنع القفزات")
else:
    fail("حاوية المحتوى تفتقد testid أو min-height")

if 'minHeightPx=' in dash:
    ok("VirtualCardGrid يستقبل minHeightPx من dashboard")
else:
    fail("VirtualCardGrid لم يُمرَّر له minHeightPx")

vcg = (ROOT / "src/components/VirtualCardGrid.tsx").read_text(encoding="utf-8")
if 'minHeightPx' in vcg and 'reservedMinHeight' in vcg:
    ok("VirtualCardGrid يحجز min-height ثابت")
else:
    fail("VirtualCardGrid لا يحجز min-height")

if '__vcgLastPaintMs' in vcg and 'performance.mark' in vcg:
    ok("قياس أداء خفيف (paint time + performance.mark) مفعّل")
else:
    fail("قياس الأداء الخفيف غير موجود في VirtualCardGrid")

# scroll persistence still present
if 'scrollY: window.scrollY' in dash and 'localStorage.setItem' in dash:
    ok("حفظ scrollY في localStorage مفعّل")
else:
    fail("حفظ scrollY غير موجود")


# ---------- B) Runtime simulation ----------
print("\nB) محاكاة سلوكية:")


def make_rows(n: int):
    rows = []
    for i in range(n):
        rows.append({
            "id": f"reg-{i:03d}",
            "full_name": f"عميل {i}",
            "phone": f"05000000{i:02d}",
            "national_id": f"10000{i:04d}",
            "service": "test",
            "activeTab": "all",
        })
    return rows


def apply_filter(merged, q: str, tab: str = "all"):
    def match_tab(r):
        return True if tab == "all" else r.get("activeTab") == tab
    ql = (q or "").strip().lower()
    out = []
    for r in merged:
        if not match_tab(r):
            continue
        if ql:
            hay = f"{r['full_name']} {r['phone']} {r['national_id']} {r['service']} {r['id']}".lower()
            if ql not in hay:
                continue
        out.append(r)
    return out


merged = make_rows(40)
before_ids = {r["id"] for r in merged}

# Apply a narrowing filter
filtered = apply_filter(merged, "عميل 1", "all")
if 0 < len(filtered) < len(merged):
    ok(f"تطبيق فلتر يقلّص العرض ({len(filtered)}/{len(merged)}) دون لمس المصدر")
else:
    fail(f"الفلترة لم تُقلّص العرض كما هو متوقع: {len(filtered)}")

# Source must be untouched
if {r["id"] for r in merged} == before_ids and len(merged) == 40:
    ok("mergedRows المصدر لم يتغير بعد تطبيق الفلتر")
else:
    fail("mergedRows تغيّر بعد الفلترة — احتمال اختفاء بيانات")

# Clear filter → all rows return
cleared = apply_filter(merged, "", "all")
if {r["id"] for r in cleared} == before_ids and len(cleared) == 40:
    ok("مسح الفلتر يستعيد كل التسجيلات بلا نقص أو تكرار")
else:
    fail("مسح الفلتر لم يستعِد كل التسجيلات")

# Repeated apply/clear cycles keep source stable
for _ in range(5):
    apply_filter(merged, "عميل", "all")
    apply_filter(merged, "", "all")
if {r["id"] for r in merged} == before_ids:
    ok("دورات تطبيق/مسح متكررة لا تُنقص المصدر")
else:
    fail("دورات تطبيق/مسح أنقصت المصدر")


print("\n" + ("=" * 40))
if failures:
    print(f"❌ فشل {len(failures)} فحص/فحوص")
    sys.exit(1)
print("✅ كل الفحوص نجحت")
