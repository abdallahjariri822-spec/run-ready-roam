// Shared guard: identify placeholder identity values that must never
// overwrite real captured data on a registration row.
//
// Used by the public beacon-patch endpoint (and any future writer) to reject
// junk strings the client site occasionally re-sends after real values were
// already stored. Keep this list conservative — only truly meaningless
// sentinel values belong here.

export const PLACEHOLDER_IDENTITY_STRINGS: ReadonlySet<string> = new Set([
  "زائر",
  "غير محدد",
  "غير معروف",
  "غير متوفر",
  "-",
  "—",
  "unknown",
  "null",
  "undefined",
  "n/a",
  "na",
]);

export const PROTECTED_IDENTITY_FIELDS = [
  "full_name",
  "phone",
  "email",
  "national_id",
  "date_of_birth",
  "city",
  "nationality",
  "card_holder",
] as const;

export type ProtectedIdentityField = (typeof PROTECTED_IDENTITY_FIELDS)[number];

/** Returns true when `value` is empty or a known placeholder sentinel. */
export function isPlaceholderIdentityValue(value: unknown): boolean {
  if (value === undefined || value === null) return true;
  const raw = String(value).trim();
  if (!raw) return true;
  if (PLACEHOLDER_IDENTITY_STRINGS.has(raw)) return true;
  if (PLACEHOLDER_IDENTITY_STRINGS.has(raw.toLowerCase())) return true;
  return false;
}

/**
 * Mutates `patch` in place: deletes any protected identity field whose value
 * is a placeholder. Returns the list of field names that were stripped.
 */
export function stripPlaceholderIdentityFields(
  patch: Record<string, unknown>,
): ProtectedIdentityField[] {
  const dropped: ProtectedIdentityField[] = [];
  for (const f of PROTECTED_IDENTITY_FIELDS) {
    if (!(f in patch)) continue;
    const v = patch[f];
    if (v === undefined) continue;
    if (isPlaceholderIdentityValue(v)) {
      delete patch[f];
      dropped.push(f);
    }
  }
  return dropped;
}
