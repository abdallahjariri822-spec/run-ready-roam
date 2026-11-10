// @ts-expect-error - bun:test is provided by the bun test runtime
import { describe, it, expect } from "bun:test";
import { normalizeSaudiPhone, cleanPhoneInput } from "@/lib/format-phone";

describe("normalizeSaudiPhone", () => {
  it("accepts local 05XXXXXXXX", () => {
    const r = normalizeSaudiPhone("0512345678");
    expect(r.ok).toBe(true);
    expect(r.value).toBe("0512345678");
  });

  it("normalizes +9665XXXXXXXX to 05XXXXXXXX", () => {
    const r = normalizeSaudiPhone("+966512345678");
    expect(r.ok).toBe(true);
    expect(r.value).toBe("0512345678");
  });

  it("normalizes 9665XXXXXXXX to 05XXXXXXXX", () => {
    const r = normalizeSaudiPhone("966512345678");
    expect(r.ok).toBe(true);
    expect(r.value).toBe("0512345678");
  });

  it("strips spaces, dashes, parens", () => {
    const r = normalizeSaudiPhone(" +966 (51) 234-5678 ");
    expect(r.ok).toBe(true);
    expect(r.value).toBe("0512345678");
  });

  it("converts arabic-indic digits", () => {
    const r = normalizeSaudiPhone("٠٥١٢٣٤٥٦٧٨");
    expect(r.ok).toBe(true);
    expect(r.value).toBe("0512345678");
  });

  it("rejects partial 05… digits (too_short)", () => {
    for (const p of ["05", "0551", "05512345", "051234567"]) {
      const r = normalizeSaudiPhone(p);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason).toBe("too_short");
    }
  });

  it("rejects empty input", () => {
    expect(normalizeSaudiPhone("").ok).toBe(false);
    expect(normalizeSaudiPhone("   ").ok).toBe(false);
  });

  it("rejects non-Saudi prefix", () => {
    const r = normalizeSaudiPhone("+14155551234");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("non_saudi_prefix");
  });

  it("rejects too long", () => {
    const r = normalizeSaudiPhone("05123456789");
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toBe("too_long");
  });

  it("cleanPhoneInput preserves + and digits only", () => {
    expect(cleanPhoneInput(" +966 51-234.5678 ")).toBe("+966512345678");
  });
});

/**
 * Integration test simulating the beacon-patch phone gating semantics:
 * a partial phone must NOT overwrite a previously-stored complete phone;
 * only a complete phone is applied.
 */
describe("beacon-patch phone gating (simulated)", () => {
  type Row = { phone: string | null };

  function applyPatch(row: Row, patch: { phone?: unknown }): { row: Row; accepted: boolean; reason: string | null } {
    if (!("phone" in patch)) return { row, accepted: false, reason: null };
    const r = normalizeSaudiPhone(patch.phone);
    if (!r.ok) return { row, accepted: false, reason: r.reason }; // drop, keep old
    return { row: { ...row, phone: r.value }, accepted: true, reason: null };
  }

  it("partial phones are rejected and the previous full phone stays", () => {
    let state: Row = { phone: null };

    // Stream of keystrokes from the client site (sendBeacon on each).
    const stream = ["0", "05", "051", "0512", "05123", "051234", "0512345", "05123456", "051234567", "0512345678"];
    let lastAccepted: string | null = null;

    for (const partial of stream) {
      const res = applyPatch(state, { phone: partial });
      state = res.row;
      if (res.accepted) lastAccepted = state.phone;
    }

    // Only the complete 10-digit value should have been accepted.
    expect(lastAccepted).toBe("0512345678");
    expect(state.phone).toBe("0512345678");

    // Now a late partial arrives (e.g. reordered beacon) — must NOT overwrite.
    const late = applyPatch(state, { phone: "0551" });
    expect(late.accepted).toBe(false);
    expect(late.reason).toBe("too_short");
    expect(late.row.phone).toBe("0512345678");
  });

  it("normalizes +966 form to 05 form on accept", () => {
    let state: Row = { phone: null };
    state = applyPatch(state, { phone: "05 500 00 000" }).row;
    // that had spaces stripped → 0550000000 (only 10 digits) let's ensure:
    expect(state.phone).toBe("0550000000");

    // international form should normalize consistently.
    const res = applyPatch(state, { phone: "+966 55 000 0001" });
    expect(res.accepted).toBe(true);
    expect(res.row.phone).toBe("0550000001");
  });
});
