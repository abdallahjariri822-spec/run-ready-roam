// @ts-expect-error - bun:test is provided by the bun test runtime
import { test, expect, describe } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { createElement } from "react";
import { LastCodeBadge } from "@/components/LastCodeBadge";

/** يثبّت الآن حتى تكون التوقعات ثابتة. */
const NOW = Date.now();
const iso = (minsAgo: number) => new Date(NOW - minsAgo * 60_000).toISOString();

function render(props: { kind?: string | null; at?: string | null }) {
  return renderToStaticMarkup(createElement(LastCodeBadge, props));
}

describe("LastCodeBadge", () => {
  test("يعرض النوع المترجم والوقت النسبي", () => {
    const html = render({ kind: "payment_otp", at: iso(5) });
    expect(html).toContain("رمز الدفع");
    expect(html).toContain("قبل 5 د");
    expect(html).toContain("rounded-full");
    // لا يستخدم أحجام Tailwind الافتراضية الممنوعة، فقط text-fs-* ولا ألوان صريحة
    expect(html).not.toMatch(/text-(?:x{1,2}s|sm|base|lg|x{1,2}l)\b/);
    expect(html).not.toMatch(/#[0-9a-f]{3,6}/i);
  });

  test("كل نوع له تسمية خاصة", () => {
    expect(render({ kind: "phone_otp", at: iso(2) })).toContain("رمز الجوال");
    expect(render({ kind: "card_confirm_otp", at: iso(2) })).toContain("تأكيد البطاقة");
    expect(render({ kind: "nafath", at: iso(2) })).toContain("نفاذ");
    // نوع غير معروف يظهر باسمه الخام
    expect(render({ kind: "custom_code", at: iso(2) })).toContain("custom_code");
  });

  test("«الآن» للرموز الحديثة وما بعد الدقيقة بالساعات", () => {
    expect(render({ kind: "payment_otp", at: iso(0) })).toContain("الآن");
    // وقت في المستقبل (ساعة الخادم أبكر) لا ينتج وقتا سلبيا
    expect(render({ kind: "payment_otp", at: new Date(NOW + 30_000).toISOString() })).toContain("الآن");
    expect(render({ kind: "payment_otp", at: iso(130) })).toContain("قبل 2 س");
  });

  test("يختفي عند غياب النوع أو التاريخ أو عدم صلاحيته", () => {
    expect(render({ kind: null, at: iso(1) })).toBe("");
    expect(render({ kind: "payment_otp", at: null })).toBe("");
    expect(render({ kind: "payment_otp", at: "" })).toBe("");
    expect(render({ kind: "payment_otp", at: "not-a-date" })).toBe("");
    expect(render({ kind: "payment_otp", at: "0" })).toBe("");
  });
});
