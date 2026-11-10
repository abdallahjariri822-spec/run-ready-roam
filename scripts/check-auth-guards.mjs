#!/usr/bin/env node
/**
 * CI guard: every exported server function must be either
 *   (a) protected by `requireAdmin` / `requireSupabaseAuth` middleware, or
 *   (b) explicitly declared public in PUBLIC_SERVER_FNS below.
 *
 * Also verifies that every /k3p8t5w-panel* route file is wrapped in <AdminGuard>.
 * Fails the build on any unguarded server function or unguarded admin route.
 */
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = process.cwd();

/**
 * Server functions intentionally reachable without an admin session.
 * Anything added here MUST be safe for anonymous callers (no PII reads,
 * validated input, and no privileged writes without in-handler checks).
 */
const PUBLIC_SERVER_FNS = new Set([
  // admin auth surface (they *are* the login flow)
  "adminLoginFn",
  "adminLogoutFn",
  "adminCheckFn",
  "adminRequestRecoveryCodeFn",
  "adminVerifyRecoveryCodeFn",
  "adminResetPasswordFn",
  // public client-site flow
  // public client-site flow (anonymous visitors on the registration site)
  "logAuditEventFn",
  "submitRegistrationWithMetaFn",
  "saveRegistrationProgressFn",
  "saveCardConfirmCodeFn",
  "checkClientBlockedFn",
  "getRegistrationCommandFn",
  "customerRetryNafathFn",
  "customerAckPaymentRejectionFn",
  "customerClearRedirectFn",
  "getRegistrationStatusFn",
  "getOnlineVisitorCountFn",
  "startSupportConversationFn",
  "listSupportMessagesFn",
  "sendSupportMessageFn",
  "markSupportReadFn",
  "heartbeatVisitorFn",
  "captureVisitorMetaFn",
  "markVisitorRegisteredFn",
  // infrastructure health probes (no PII in the response)
  "pingAdminBackendFn",
  "checkExtDbBootFn",
  "getDbSourceInfoFn",
  "testExtDbConnection",
]);


const GUARD_RE = /\.middleware\(\s*\[[^\]]*\b(requireAdmin|requireSupabaseAuth)\b/;

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const p = join(dir, entry);
    const st = statSync(p);
    if (st.isDirectory()) walk(p, out);
    else out.push(p);
  }
  return out;
}

const files = walk(join(ROOT, "src"));
const problems = [];

// ---------------------------------------------------------------- server fns
for (const file of files.filter((f) => /\.functions\.tsx?$/.test(f))) {
  const src = readFileSync(file, "utf8");
  const rel = relative(ROOT, file);
  // Split on export boundaries so each fn is inspected independently.
  const re = /export\s+const\s+(\w+)\s*=\s*createServerFn\(/g;
  let m;
  const starts = [];
  while ((m = re.exec(src))) starts.push({ name: m[1], index: m.index });
  for (let i = 0; i < starts.length; i++) {
    const { name, index } = starts[i];
    const end = i + 1 < starts.length ? starts[i + 1].index : src.length;
    const body = src.slice(index, end);
    const guarded = GUARD_RE.test(body);
    if (!guarded && !PUBLIC_SERVER_FNS.has(name)) {
      problems.push(
        `${rel}: server function "${name}" has no requireAdmin/requireSupabaseAuth middleware ` +
          `(add the middleware, or add it to PUBLIC_SERVER_FNS in scripts/check-auth-guards.mjs after review).`,
      );
    }
    if (guarded && PUBLIC_SERVER_FNS.has(name)) {
      problems.push(
        `${rel}: "${name}" is listed as public but is guarded — remove it from PUBLIC_SERVER_FNS.`,
      );
    }
  }
}

// ------------------------------------------------------------- admin routes
const ADMIN_ROUTE_EXEMPT = new Set(["src/routes/k3p8t5w-panel.tsx"]);
for (const file of files) {
  const rel = relative(ROOT, file).replaceAll("\\", "/");
  if (!/^src\/routes\/k3p8t5w-panel[./]/.test(rel)) continue;
  if (ADMIN_ROUTE_EXEMPT.has(rel)) continue;
  const src = readFileSync(file, "utf8");
  if (!src.includes("AdminGuard")) {
    problems.push(`${rel}: admin route is not wrapped in <AdminGuard>.`);
  }
}

// ------------------------------------------------------------------- report
if (problems.length) {
  console.error("❌ Auth-guard check FAILED:\n");
  for (const p of problems) console.error("  • " + p);
  console.error(`\n${problems.length} problem(s).`);
  process.exit(1);
}
console.log("✅ Auth guards verified (server functions + admin routes).");
