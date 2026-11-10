/**
 * Guard for redirect targets received over Supabase Realtime.
 *
 * Anyone holding the anon key + a registration UUID could broadcast an
 * UPDATE-shaped payload on `client_registrations`. We refuse anything that
 * is not a same-origin relative path so an attacker cannot force the
 * victim's browser to navigate to a phishing site.
 *
 * Rules — allowed only when target:
 *   - is a non-empty string
 *   - starts with a single "/" (relative path)
 *   - does NOT start with "//" (protocol-relative → cross-origin)
 *   - does NOT start with "/\" (backslash bypass some parsers accept)
 *   - contains no CR/LF (header/URL smuggling)
 *   - contains no whitespace at the start
 */
export function isSafeRedirectTarget(target: unknown): target is string {
  if (typeof target !== "string") return false;
  if (target.length === 0 || target.length > 2048) return false;
  if (/[\r\n\t]/.test(target)) return false;
  if (!target.startsWith("/")) return false;
  if (target.startsWith("//")) return false;
  if (target.startsWith("/\\")) return false;
  return true;
}
