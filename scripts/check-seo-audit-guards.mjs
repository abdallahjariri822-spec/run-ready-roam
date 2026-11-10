#!/usr/bin/env node
// Static guard tests for the SEO audit endpoint.
// Fails the build if:
//  1) runSeoAuditFn is missing admin middleware or the in-handler 401 short-circuit.
//  2) Any UI file (component/route/hook) references runSeoAuditFn — the trigger
//     must remain server-only; no button in the app may invoke it.
//
// Run: node scripts/check-seo-audit-guards.mjs
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join, extname } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const errors = [];

// ---- 1) Server-side guards on runSeoAuditFn ----
const fnPath = join(ROOT, "src/lib/seo-audit.functions.ts");
const fnSrc = readFileSync(fnPath, "utf8");

const mustHave = [
  {
    label: "requireAdmin middleware on runSeoAuditFn",
    re: /export const runSeoAuditFn[\s\S]*?\.middleware\(\s*\[\s*requireAdmin\s*\]\s*\)/,
  },
  {
    label: "re-verify admin session inside handler via isAdminSessionValid()",
    re: /isAdminSessionValid\s*\(\s*\)/,
  },
  {
    label: "401 short-circuit when unauthorized",
    re: /setResponseStatus\(\s*401\s*\)[\s\S]*?throw\s+new\s+Response\(\s*["']Unauthorized["']/,
  },
  {
    label: "audit log written for unauthorized attempts",
    re: /logSeoAuditAttempt\(\{\s*outcome:\s*["']unauthorized["']/,
  },
  {
    label: "rate limiting: per-identity limit enforced",
    re: /recordAndCheck\(\s*`id:\$\{adminIdentity\}`/,
  },
  {
    label: "rate limiting: per-IP limit enforced",
    re: /recordAndCheck\(\s*`ip:\$\{ip\}`/,
  },
];

for (const check of mustHave) {
  if (!check.re.test(fnSrc)) {
    errors.push(`[seo-audit.functions.ts] missing: ${check.label}`);
  }
}

// ---- 2) No UI file may reference runSeoAuditFn ----
// Allowed places: the server-fn module itself, TS type files, docs.
const ALLOWED = new Set([
  "src/lib/seo-audit.functions.ts",
  "src/lib/seo-audit.server.ts",
]);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

const uiExts = new Set([".ts", ".tsx", ".jsx", ".js"]);
const srcFiles = walk(join(ROOT, "src")).filter((f) => uiExts.has(extname(f)));

for (const file of srcFiles) {
  const rel = file.slice(ROOT.length).replace(/^\/+/, "");
  if (ALLOWED.has(rel)) continue;
  const src = readFileSync(file, "utf8");
  if (/\brunSeoAuditFn\b/.test(src)) {
    errors.push(
      `[${rel}] references runSeoAuditFn — the trigger must not be exposed in the UI. ` +
        `SEO audits are run out-of-band (scheduled or ops-only).`,
    );
  }
  // Also flag any Arabic/English button label that suggests a manual trigger.
  if (/(تشغيل\s*SEO|run\s+seo\s+audit)/i.test(src)) {
    // Only flag if it appears near JSX-ish content (a button, link, or role).
    if (/<(button|Link|a|Button)\b[\s\S]{0,200}(تشغيل\s*SEO|run\s+seo\s+audit)/i.test(src)) {
      errors.push(
        `[${rel}] contains a UI element labeled to run an SEO audit. Remove the affordance.`,
      );
    }
  }
}

if (errors.length) {
  console.error("\n✗ SEO audit guard tests failed:\n");
  for (const e of errors) console.error("  - " + e);
  console.error("");
  process.exit(1);
}

console.log("✓ SEO audit guards OK (auth + rate limit enforced, no UI trigger).");
