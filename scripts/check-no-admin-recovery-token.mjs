#!/usr/bin/env node
// Fails the build if any reference to ADMIN_RECOVERY_TOKEN exists in the repo.
// This secret/fallback has been removed and must never be reintroduced.

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative, extname } from "node:path";

const ROOT = process.cwd();
const NEEDLE = "ADMIN_RECOVERY_TOKEN";

const IGNORE_DIRS = new Set([
  "node_modules",
  ".git",
  "dist",
  "build",
  ".output",
  ".vinxi",
  ".tanstack",
  ".cache",
  ".turbo",
  ".next",
  "coverage",
]);

const ALLOWED_EXTS = new Set([
  ".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs",
  ".json", ".env", ".yml", ".yaml", ".toml",
  ".md", ".mdx", ".html", ".css",
]);

const SELF = relative(ROOT, new URL(import.meta.url).pathname);

const hits = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    let st;
    try { st = statSync(full); } catch { continue; }
    if (st.isDirectory()) {
      if (IGNORE_DIRS.has(name) || name.startsWith(".")) continue;
      walk(full);
    } else if (st.isFile()) {
      const rel = relative(ROOT, full);
      if (rel === SELF) continue;
      const ext = extname(name);
      if (ext && !ALLOWED_EXTS.has(ext)) continue;
      let text;
      try { text = readFileSync(full, "utf8"); } catch { continue; }
      if (!text.includes(NEEDLE)) continue;
      text.split(/\r?\n/).forEach((line, i) => {
        if (line.includes(NEEDLE)) hits.push(`${rel}:${i + 1}: ${line.trim()}`);
      });
    }
  }
}

walk(ROOT);

if (hits.length) {
  console.error(`\n❌ Found forbidden reference to ${NEEDLE}:\n`);
  for (const h of hits) console.error("  " + h);
  console.error(`\nThe ADMIN_RECOVERY_TOKEN fallback has been removed. Do not reintroduce it.\n`);
  process.exit(1);
}

console.log(`✅ No references to ${NEEDLE} found.`);
