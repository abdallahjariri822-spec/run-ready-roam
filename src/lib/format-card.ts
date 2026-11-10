/**
 * Unified card display formatters.
 * Kept framework-free so both server and browser modules can share them.
 */

/** Normalize any card expiry input to MM/YY. Returns "" for empty. */
export function formatExpiry(v: string | null | undefined): string {
  if (v === null || v === undefined) return "";
  const raw = String(v).trim();
  if (!raw) return "";
  // Strip any decorative characters (emojis, prefixes, etc.) so only digits/slashes remain.
  const sanitized = raw.replace(/[^\d\/\-.]/g, "").replace(/[\-.]/g, "/");
  // Already in MM/YY or MM/YYYY form
  const slash = sanitized.match(/^(\d{1,2})\s*\/\s*(\d{2,4})$/);
  if (slash) {
    const mm = slash[1].padStart(2, "0").slice(-2);
    const yy = slash[2].slice(-2);
    return `${mm}/${yy}`;
  }
  const digits = sanitized.replace(/\D/g, "");
  if (digits.length >= 4) {
    // Prefer first 2 = MM, last 2 = YY (covers MMYY, MMYYYY, YYYYMM edge → best effort)
    const mm = digits.slice(0, 2);
    const yy = digits.slice(-2);
    return `${mm}/${yy}`;
  }
  if (digits.length === 3) return `0${digits[0]}/${digits.slice(1)}`;
  return digits;
}

/** Mask a card number to `•• 1234`. */
export function last4(v: string | null | undefined): string {
  if (!v) return "";
  const d = String(v).replace(/\s/g, "");
  return d.slice(-4);
}

/**
 * Card field validators. Used by admin UI to avoid showing partial junk
 * (e.g. `10` from an early sendBeacon) as a confirmed value, and by the
 * beacon PATCH endpoint to reject clearly-incomplete writes.
 */

/** Extract digits + optional single slash. */
function _digits(v: string | null | undefined): string {
  if (v === null || v === undefined) return "";
  return String(v).replace(/\D/g, "");
}

/**
 * Parse expiry into { mm, yy, yyyy } if the input can be normalized to MM/YY.
 * Accepts 3-6 digits: MYY, MMYY, MYYYY, MMYYYY (slashes/spaces ignored).
 */
function _parseExpiry(
  v: string | null | undefined,
): { mm: number; yy: number; yyyy: number } | null {
  const d = _digits(v);
  if (d.length < 3 || d.length > 6) return null;
  let mmStr: string;
  let yStr: string;
  if (d.length === 3) {
    mmStr = `0${d[0]}`;
    yStr = d.slice(1);
  } else if (d.length === 4) {
    mmStr = d.slice(0, 2);
    yStr = d.slice(2);
  } else if (d.length === 5) {
    mmStr = `0${d[0]}`;
    yStr = d.slice(1);
  } else {
    mmStr = d.slice(0, 2);
    yStr = d.slice(2);
  }
  const mm = Number(mmStr);
  if (!(mm >= 1 && mm <= 12)) return null;
  let yyyy: number;
  if (yStr.length === 2) {
    yyyy = 2000 + Number(yStr);
  } else if (yStr.length === 4) {
    yyyy = Number(yStr);
  } else {
    return null;
  }
  const yy = yyyy % 100;
  return { mm, yy, yyyy };
}

/** Not-expired = last day of expiry month >= today (UTC). */
function _notExpired(mm: number, yyyy: number): boolean {
  const now = new Date();
  const endOfMonth = new Date(Date.UTC(yyyy, mm, 0, 23, 59, 59));
  return endOfMonth.getTime() >= now.getTime();
}

/** Valid expiry = parseable MM/YY, year within [current year, current+20], not expired. */
export function isValidExpiry(v: string | null | undefined): boolean {
  const p = _parseExpiry(v);
  if (!p) return false;
  const currentYear = new Date().getUTCFullYear();
  if (p.yyyy < currentYear || p.yyyy > currentYear + 20) return false;
  return _notExpired(p.mm, p.yyyy);
}

/** Human reason when an expiry value is not acceptable. Empty string if OK. */
export function expiryInvalidReason(v: string | null | undefined): string {
  if (v === null || v === undefined || String(v).trim() === "") return "فارغ";
  const d = _digits(v);
  if (d.length < 3) return `ناقص (${d.length} رقم فقط — يلزم MM/YY)`;
  if (d.length > 6) return "طويل جداً";
  const p = _parseExpiry(v);
  if (!p) return "صيغة غير صالحة (يلزم MM/YY)";
  if (!(p.mm >= 1 && p.mm <= 12))
    return `شهر غير صالح (${String(p.mm).padStart(2, "0")})`;
  const currentYear = new Date().getUTCFullYear();
  if (p.yyyy < currentYear) return `سنة منتهية (${p.yyyy})`;
  if (p.yyyy > currentYear + 20) return `سنة بعيدة جداً (${p.yyyy})`;
  if (!_notExpired(p.mm, p.yyyy))
    return `منتهية (${String(p.mm).padStart(2, "0")}/${String(p.yy).padStart(2, "0")})`;
  return "";
}

/** CVV must be 3 or 4 digits. */
export function isValidCvv(v: string | null | undefined): boolean {
  const d = _digits(v);
  return d.length === 3 || d.length === 4;
}

/** Human reason when a CVV value is not acceptable. Empty string if OK. */
export function cvvInvalidReason(v: string | null | undefined): string {
  if (v === null || v === undefined || String(v).trim() === "") return "فارغ";
  const d = _digits(v);
  if (d.length < 3) return `ناقص (${d.length} رقم فقط)`;
  if (d.length > 4) return `طويل (${d.length} أرقام)`;
  return "";
}
