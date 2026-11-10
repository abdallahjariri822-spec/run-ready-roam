// Stub: request meta helper for admin-only project.
export function getVisitorRequestMeta(): {
  ip: string | null;
  country: string | null;
  userAgent: string | null;
  referrer: string | null;
} {
  return { ip: null, country: null, userAgent: null, referrer: null };
}
