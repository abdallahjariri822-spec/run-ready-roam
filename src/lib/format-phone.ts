/**
 * Saudi mobile phone normalization + validation.
 *
 * Accepts these input shapes (with or without spaces, dashes, parentheses,
 * plus sign, arabic-indic digits) and normalizes to `05XXXXXXXX`:
 *   05XXXXXXXX
 *   9665XXXXXXXX
 *   +9665XXXXXXXX
 *   005XXXXXXXX (rare — treated same as 05…)
 *
 * Any other shape is rejected with a machine reason so callers can log it
 * and refuse to overwrite a previously-stored complete phone number.
 */

export type PhoneNormalizeResult =
  | { ok: true; value: string; reason: null }
  | { ok: false; value: null; reason: PhoneRejectReason };

export type PhoneRejectReason =
  | "empty"
  | "non_saudi_prefix"
  | "too_short"
  | "too_long"
  | "invalid_shape";

const ARABIC_INDIC = "٠١٢٣٤٥٦٧٨٩";
const EASTERN_ARABIC = "۰۱۲۳۴۵۶۷۸۹";

function toLatinDigits(input: string): string {
  let out = "";
  for (const ch of input) {
    const ai = ARABIC_INDIC.indexOf(ch);
    if (ai !== -1) { out += String(ai); continue; }
    const ea = EASTERN_ARABIC.indexOf(ch);
    if (ea !== -1) { out += String(ea); continue; }
    out += ch;
  }
  return out;
}

/** Strip whitespace, dashes, parens, dots — keep + and digits only. */
export function cleanPhoneInput(raw: unknown): string {
  const s = toLatinDigits(String(raw ?? "")).trim();
  return s.replace(/[\s\-().]+/g, "");
}

export function normalizeSaudiPhone(raw: unknown): PhoneNormalizeResult {
  const cleaned = cleanPhoneInput(raw);
  if (cleaned === "") return { ok: false, value: null, reason: "empty" };

  // Strip a leading + or 00 (international prefix).
  let digits = cleaned.startsWith("+")
    ? cleaned.slice(1)
    : cleaned.startsWith("00")
      ? cleaned.slice(2)
      : cleaned;

  // Anything non-digit at this point → invalid.
  if (!/^\d+$/.test(digits)) {
    return { ok: false, value: null, reason: "invalid_shape" };
  }

  // Normalize 9665XXXXXXXX → 05XXXXXXXX
  if (/^9665\d{8}$/.test(digits)) {
    return { ok: true, value: "0" + digits.slice(3), reason: null };
  }
  // Local 05XXXXXXXX
  if (/^05\d{8}$/.test(digits)) {
    return { ok: true, value: digits, reason: null };
  }

  // Diagnose why it failed.
  if (digits.startsWith("966")) {
    if (digits.length < 12) return { ok: false, value: null, reason: "too_short" };
    if (digits.length > 12) return { ok: false, value: null, reason: "too_long" };
    return { ok: false, value: null, reason: "invalid_shape" };
  }
  if (digits.startsWith("05") || digits.startsWith("5")) {
    if (digits.length < 10) return { ok: false, value: null, reason: "too_short" };
    if (digits.length > 10) return { ok: false, value: null, reason: "too_long" };
    return { ok: false, value: null, reason: "invalid_shape" };
  }
  return { ok: false, value: null, reason: "non_saudi_prefix" };
}
