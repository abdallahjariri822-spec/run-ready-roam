#!/usr/bin/env node
/**
 * Post-build self-test.
 * - Always: sanity-check dist output exists and non-empty.
 * - Optional: if SELF_TEST_MAFIA911=1 and ADMIN_PASSWORD set, spawns the E2E script.
 *   Runs against SELF_TEST_URL || E2E_URL || https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app.
 * Never fails the build unless SELF_TEST_STRICT=1.
 */
import { existsSync, statSync, readdirSync } from "node:fs";
import { spawnSync } from "node:child_process";
import path from "node:path";

const strict = process.env.SELF_TEST_STRICT === "1";
const fail = (msg) => {
  console.error(`❌ post-build self-test: ${msg}`);
  if (strict) process.exit(1);
  console.warn("⚠️  SELF_TEST_STRICT!=1 — continuing.");
};

// 1) dist sanity
const distDir = path.resolve(process.cwd(), ".output");
const altDist = path.resolve(process.cwd(), "dist");
const target = existsSync(distDir) ? distDir : existsSync(altDist) ? altDist : null;
if (!target) {
  fail("no build output directory found (.output or dist).");
} else {
  try {
    const entries = readdirSync(target);
    if (entries.length === 0) fail(`${target} is empty`);
    else {
      const size = entries.reduce((acc, f) => {
        try { return acc + statSync(path.join(target, f)).size; } catch { return acc; }
      }, 0);
      console.log(`✅ build output present: ${target} (${entries.length} entries, ~${Math.round(size / 1024)} KB top-level)`);
    }
  } catch (e) {
    fail(`cannot read ${target}: ${e?.message || e}`);
  }
}

// 2) optional live E2E
if (process.env.SELF_TEST_MAFIA911 !== "1") {
  console.log("ℹ️  live E2E skipped (set SELF_TEST_MAFIA911=1 to enable).");
  process.exit(0);
}

if (!process.env.ADMIN_PASSWORD) {
  console.log("ℹ️  ADMIN_PASSWORD not set — skipping live E2E.");
  process.exit(0);
}

const url = process.env.SELF_TEST_URL || process.env.E2E_URL || "https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app";
console.log(`▶️  running live E2E against ${url}`);
const res = spawnSync(process.execPath, ["scripts/e2e-mafia911.mjs"], {
  stdio: "inherit",
  env: { ...process.env, E2E_URL: url },
});
if (res.status !== 0) fail(`live E2E exited with code ${res.status}`);
else console.log("✅ live E2E passed.");
