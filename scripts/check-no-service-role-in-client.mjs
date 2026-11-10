#!/usr/bin/env node
// Fails the build if SUPABASE_SERVICE_ROLE_KEY (or any *SERVICE_ROLE* env var)
// is referenced from a client-reachable source file.
//
// Allowed locations:
//  - *.server.ts / *.server.tsx  (blocked from client bundles by filename)
//  - *.functions.ts / *.functions.tsx  (handler bodies stripped from client bundle)
//  - scripts/ and this file itself
//
// Always blocked:
//  - import.meta.env.*SERVICE_ROLE* anywhere (would ship the secret to the browser)
//  - VITE_*SERVICE_ROLE* env names anywhere (VITE_ vars are client-visible)

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";

const ROOT = process.cwd();
const SRC = join(ROOT, "src");

const IGNORE_DIRS = new Set([
  "node_modules", ".git", "dist", "build", ".output",
  ".vinxi", ".tanstack", ".cache", ".turbo", ".next", "coverage",
]);
const SCAN_EXTS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

const SELF = relative(ROOT, new URL(import.meta.url).pathname);

// Matches things like SUPABASE_SERVICE_ROLE_KEY, EXT_SUPABASE_SERVICE_ROLE_KEY,
// SB_SERVICE_ROLE_KEY, MY_SERVICE_ROLE_TOKEN, ...
const SERVICE_ROLE_TOKEN = /\b[A-Z0-9_]*SERVICE_ROLE[A-Z0-9_]*\b/;
const PROCESS_ENV_READ = /\bprocess\.env\.[A-Z0-9_]*SERVICE_ROLE[A-Z0-9_]*\b/;
const IMPORT_META_ENV_READ = /\bimport\.meta\.env\.[A-Za-z0-9_]*SERVICE_ROLE[A-Za-z0-9_]*\b/;
const VITE_SERVICE_ROLE = /\bVITE_[A-Z0-9_]*SERVICE_ROLE[A-Z0-9_]*\b/;

function isServerOnlyFile(rel) {
  return /\.(server|functions)\.(ts|tsx|js|jsx|mjs|cjs)$/.test(rel);
}

const violations = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) {
      if (IGNORE_DIRS.has(name) || name.startsWith(".")) continue;
      walk(full);
      continue;
    }
    if (!st.isFile()) continue;
    const rel = relative(ROOT, full);
    if (rel === SELF) continue;
    if (!SCAN_EXTS.has(extname(name))) continue;
    const text = readFileSync(full, "utf8");
    const lines = text.split(/\r?\n/);
    const serverOnly = isServerOnlyFile(rel);

    lines.forEach((line, i) => {
      const trimmed = line.trim();
      if (trimmed.startsWith("//") || trimmed.startsWith("*")) return;

      // Always block: browser-visible env reads for service role
      if (IMPORT_META_ENV_READ.test(line) || VITE_SERVICE_ROLE.test(line)) {
        violations.push({
          rel, line: i + 1, code: trimmed,
          reason: "service-role key must never be read via import.meta.env / VITE_*",
        });
        return;
      }

      // In client-reachable files: block actual env reads of *SERVICE_ROLE* vars.
      // Bare identifier mentions inside strings/regex (UI copy, error matching) are safe.
      if (!serverOnly && PROCESS_ENV_READ.test(line)) {
        violations.push({
          rel, line: i + 1, code: trimmed,
          reason: "process.env.*SERVICE_ROLE* read in client-reachable file (rename to *.server.ts or move into a createServerFn handler)",
        });
      }
    });
  }
}

walk(SRC);

if (violations.length) {
  console.error("\n❌ SUPABASE_SERVICE_ROLE_KEY leak check failed:\n");
  for (const v of violations) {
    console.error(`  ${v.rel}:${v.line}`);
    console.error(`    ${v.code}`);
    console.error(`    → ${v.reason}\n`);
  }
  console.error("Service-role keys must never reach the browser bundle.\n");
  process.exit(1);
}

console.log("✅ No client-side references to SUPABASE_SERVICE_ROLE_KEY found.");
