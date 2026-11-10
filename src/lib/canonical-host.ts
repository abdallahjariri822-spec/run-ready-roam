/**
 * Single source of truth for the project's official domain.
 *
 * Override via `VITE_CANONICAL_HOST` (set in deploy env). Any host that is
 * NOT equal to `CANONICAL_HOST` is considered a Legacy Domain and will be
 * blocked by `src/lib/domain-safety.ts` and the SSR middleware.
 *
 * canonical, sitemap, robots, og:url, JSON-LD, allowed-domain checks, headers
 * and middleware all derive their host from this constant — change once, take
 * effect everywhere.
 *
 * No legacy domain is hardcoded as fallback. If the env var is not set, the
 * canonical origin is empty and URLs fall back to relative paths.
 */
const FALLBACK_HOST = "";

function readEnvHost(): string | undefined {
  // Vite-injected at build time on the client; `process.env` on the server.
  const fromVite =
    typeof import.meta !== "undefined"
      ? (import.meta as ImportMeta & { env?: Record<string, string | undefined> }).env
          ?.VITE_CANONICAL_HOST
      : undefined;
  const fromNode =
    typeof process !== "undefined" ? process.env?.VITE_CANONICAL_HOST : undefined;
  return fromVite || fromNode || undefined;
}

export const CANONICAL_HOST: string = readEnvHost() || FALLBACK_HOST;
export const CANONICAL_ORIGIN: string = CANONICAL_HOST ? `https://${CANONICAL_HOST}` : "";

/** True if the given host string matches the canonical host (case-insensitive). */
export function isCanonicalHost(host: string | null | undefined): boolean {
  if (!host || !CANONICAL_HOST) return false;
  return host.toLowerCase() === CANONICAL_HOST.toLowerCase();
}

/** True if the host should be treated as a Legacy Domain (anything ≠ canonical). */
export function isLegacyHost(host: string | null | undefined): boolean {
  if (!CANONICAL_HOST) return false;
  return !isCanonicalHost(host);
}
