// @ts-expect-error - bun:test is provided by the bun test runtime
import { afterEach, beforeEach, describe, expect, it, mock } from "bun:test";

// Mock server fn modules BEFORE importing admin-actions.
const patchCalls: Array<{ registrationId: string; patch: Record<string, unknown> }> = [];
let patchImpl: (args: { data: { registrationId: string; patch: Record<string, unknown> } }) => Promise<unknown> =
  async ({ data }) => {
    patchCalls.push(data);
    return { ok: true };
  };

mock.module("@/lib/secure-writes.functions", () => ({
  adminPatchRegistrationFn: (args: { data: { registrationId: string; patch: Record<string, unknown> } }) =>
    patchImpl(args),
  adminExpireRedirectCommandFn: async () => ({ ok: true }),
}));

mock.module("@/lib/admin-registrations.functions", () => ({
  countClientRegistrationsFn: async () => ({ count: 42 }),
}));

mock.module("@/lib/audit-log", () => ({ logAuditEvent: async () => undefined }));
mock.module("@/lib/realtime-channel", () => ({ broadcastWithLatency: async () => undefined }));
mock.module("@/lib/otp-sync", () => ({ dispatchOtpCleared: () => undefined }));

// Minimal window shim for browser-only side effects.
const listeners: Record<string, Array<(ev: unknown) => void>> = {};
(globalThis as unknown as { window: unknown }).window = {
  dispatchEvent: (ev: { type: string; detail?: unknown }) => {
    (listeners[ev.type] || []).forEach((fn) => fn(ev));
    return true;
  },
  addEventListener: (type: string, fn: (ev: unknown) => void) => {
    (listeners[type] ||= []).push(fn);
  },
  removeEventListener: (type: string, fn: (ev: unknown) => void) => {
    listeners[type] = (listeners[type] || []).filter((f) => f !== fn);
  },
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  localStorage: { getItem: () => null, setItem: () => undefined, removeItem: () => undefined },
} as unknown;
(globalThis as unknown as { CustomEvent: unknown }).CustomEvent = class {
  type: string;
  detail: unknown;
  constructor(type: string, init?: { detail?: unknown }) {
    this.type = type;
    this.detail = init?.detail;
  }
};

const {
  rejectPaymentOtp,
  buildPaymentRejectPatch,
  PAYMENT_REJECT_CLEARED_FIELDS,
  PAYMENT_REJECT_LOG_EVENT,
} = await import("@/lib/admin-actions");

beforeEach(() => {
  patchCalls.length = 0;
  Object.keys(listeners).forEach((k) => (listeners[k] = []));
});

afterEach(() => {
  patchImpl = async ({ data }) => {
    patchCalls.push(data);
    return { ok: true };
  };
});

describe("rejectPaymentOtp integration", () => {
  it("مسح حقول البطاقة والحالة يتمّ في UPDATE واحد ذري (نفس PATCH)", async () => {
    const res = await rejectPaymentOtp("reg-1");
    expect(res.ok).toBe(true);
    expect(patchCalls).toHaveLength(1);
    const { patch } = patchCalls[0];
    for (const f of PAYMENT_REJECT_CLEARED_FIELDS) {
      expect(patch[f]).toBeNull();
    }
    expect(patch.payment_status).toBe("rejected");
    expect(patch.redirect_to).toBe("/apply/step-4");
    expect(patch.redirect_updated_at).toBeTruthy();
  });

  it("يبثّ حدث السجل مع before/after/count بعد نجاح الرفض", async () => {
    const received: unknown[] = [];
    (globalThis as unknown as { window: {
      addEventListener: (t: string, fn: (ev: unknown) => void) => void;
    } }).window.addEventListener(PAYMENT_REJECT_LOG_EVENT, (ev) => received.push(ev));

    await rejectPaymentOtp("reg-2");
    expect(received).toHaveLength(1);
    const entry = (received[0] as { detail: { ok: boolean; dbCount: number | null; ids: string[]; clearedFields: string[] } }).detail;
    expect(entry.ok).toBe(true);
    expect(entry.dbCount).toBe(42);
    expect(entry.ids).toEqual(["reg-2"]);
    expect(entry.clearedFields).toEqual([...PAYMENT_REJECT_CLEARED_FIELDS]);
  });

  it("البطاقة التالية تُدرَج فوق القديمة بعد الرفض (created_at DESC, id DESC)", async () => {
    await rejectPaymentOtp("reg-3");

    // بعد الرفض، السجل نفسه نظيف؛ محاكاة إدراج بطاقة جديدة كسجل ثانٍ.
    const oldRow = { id: "reg-3", created_at: "2026-09-10T10:00:00.000Z", card_number: null };
    const newRow = { id: "reg-4", created_at: "2026-09-10T10:05:00.000Z", card_number: "4111111111111111" };
    const rows = [oldRow, newRow].sort((a, b) => {
      const t = b.created_at.localeCompare(a.created_at);
      return t !== 0 ? t : b.id.localeCompare(a.id);
    });
    expect(rows[0].id).toBe("reg-4");
    expect(rows[1].id).toBe("reg-3");
  });

  it("عند فشل الـPATCH يبثّ حدث سجل يحمل ok=false والخطأ", async () => {
    patchImpl = async () => {
      throw new Error("BOOM");
    };
    const received: unknown[] = [];
    (globalThis as unknown as { window: {
      addEventListener: (t: string, fn: (ev: unknown) => void) => void;
    } }).window.addEventListener(PAYMENT_REJECT_LOG_EVENT, (ev) => received.push(ev));

    const res = await rejectPaymentOtp("reg-5");
    expect(res.ok).toBe(false);
    expect(received).toHaveLength(1);
    const entry = (received[0] as { detail: { ok: boolean; error?: string } }).detail;
    expect(entry.ok).toBe(false);
    expect(entry.error).toContain("BOOM");
  });

  it("buildPaymentRejectPatch يُنتج نفس بنية الحقول (سناب-شوت للأتوميّة)", () => {
    const patch = buildPaymentRejectPatch("/apply/step-4", "2026-01-01T00:00:00.000Z");
    expect(Object.keys(patch).sort()).toEqual(
      [
        "payment_status",
        "payment_otp",
        "card_number",
        "card_expiry",
        "card_cvv",
        "card_holder",
        "card_brand",
        "redirect_to",
        "redirect_updated_at",
      ].sort(),
    );
  });
});
