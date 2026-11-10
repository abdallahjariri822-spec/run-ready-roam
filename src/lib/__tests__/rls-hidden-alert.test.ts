// @ts-expect-error - bun:test is provided by the bun test runtime
import { describe, it, expect } from "bun:test";

/**
 * منطق تنبيه "سجل مخفي / RLS":
 * يجب أن يقارن مقابل عدد الصفوف الخام (rows) قبل الدمج،
 * لأن دمج بطاقتين لنفس التسجيل ضمن نافذة 15 ثانية يقلّل
 * mergedRows.length بشكل مقصود ولا يعني وجود حجب RLS.
 */
function shouldShowHiddenAlert(dbTotalCount: number | null, rawRowsLen: number): boolean {
  return dbTotalCount !== null && rawRowsLen < dbTotalCount;
}

// محاكاة مبسّطة لدمج تحديثات نفس التسجيل ضمن نافذة زمنية.
function mergeWithinWindow<T extends { registration_id: string; created_at: number }>(
  rows: T[],
  windowMs = 15_000,
): T[] {
  const sorted = [...rows].sort((a, b) => b.created_at - a.created_at);
  const kept: T[] = [];
  for (const r of sorted) {
    const dup = kept.find(
      (k) => k.registration_id === r.registration_id && Math.abs(k.created_at - r.created_at) <= windowMs,
    );
    if (!dup) kept.push(r);
  }
  return kept;
}

describe("RLS hidden-record alert", () => {
  it("لا يُظهر تنبيه عند تطابق rows.length مع dbTotalCount حتى لو انخفض mergedRows", () => {
    const now = Date.now();
    const rows = [
      { registration_id: "r1", created_at: now },
      { registration_id: "r1", created_at: now - 5_000 }, // ضمن 15s → يُدمج
    ];
    const merged = mergeWithinWindow(rows);
    expect(rows.length).toBe(2);
    expect(merged.length).toBe(1); // الدمج يقلّل العرض
    expect(shouldShowHiddenAlert(2, rows.length)).toBe(false); // ✅ لا إنذار خاطئ
    expect(shouldShowHiddenAlert(2, merged.length)).toBe(true); // ❌ لو قارنّا بعد الدمج
  });

  it("يُظهر التنبيه فقط عند نقص فعلي في الصفوف الخام", () => {
    expect(shouldShowHiddenAlert(10, 9)).toBe(true);
    expect(shouldShowHiddenAlert(10, 10)).toBe(false);
    expect(shouldShowHiddenAlert(null, 5)).toBe(false);
  });

  it("تحديثات متلاحقة لنفس التسجيل خارج نافذة 15s لا تُدمج", () => {
    const now = Date.now();
    const rows = [
      { registration_id: "r1", created_at: now },
      { registration_id: "r1", created_at: now - 20_000 }, // خارج النافذة
    ];
    expect(mergeWithinWindow(rows).length).toBe(2);
    expect(shouldShowHiddenAlert(2, rows.length)).toBe(false);
  });
});
