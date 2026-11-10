#!/usr/bin/env node
/**
 * Unit tests for isSafeRedirectTarget — the guard used by
 * use-redirect-listener to block cross-origin redirect_to payloads
 * broadcast over Supabase Realtime.
 *
 * Wired into `prebuild` so a regression fails the build.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, resolve } from "node:path";
import { transformSync } from "esbuild";

const here = dirname(fileURLToPath(import.meta.url));
const srcPath = resolve(here, "..", "src/lib/redirect-safety.ts");
const source = readFileSync(srcPath, "utf8");
const { code } = transformSync(source, { loader: "ts", format: "esm" });

const mod = await import(
  "data:text/javascript;base64," + Buffer.from(code).toString("base64")
);
const { isSafeRedirectTarget } = mod;

const ALLOW = [
  "/",
  "/q7v2m9x-portal",
  "/k3p8t5w-panel",
  "/k3p8t5w-panel/errors",
  "/otp?step=2",
  "/payment#confirm",
  "/a/b/c?x=1&y=2",
];

const DENY = [
  // wrong type / empty
  null,
  undefined,
  123,
  {},
  [],
  "",
  // absolute URLs
  "https://evil.example.com",
  "http://evil.example.com/path",
  "HTTPS://evil.example.com",
  "javascript:alert(1)",
  "data:text/html,<script>alert(1)</script>",
  "vbscript:msgbox(1)",
  "file:///etc/passwd",
  // protocol-relative → cross-origin
  "//evil.example.com",
  "//evil.example.com/path",
  // backslash bypass some URL parsers treat as //
  "/\\evil.example.com",
  // missing leading slash
  "mafia",
  "./q7v2m9x-portal",
  "../q7v2m9x-portal",
  " /q7v2m9x-portal",
  // header/URL smuggling
  "/path\r\nLocation: https://evil",
  "/path\nfoo",
  "/path\tfoo",
  // absurdly long
  "/" + "a".repeat(4096),
];

let failed = 0;

for (const t of ALLOW) {
  const ok = isSafeRedirectTarget(t);
  if (!ok) {
    console.error(`FAIL: expected ALLOW but got DENY for ${JSON.stringify(t)}`);
    failed++;
  }
}

for (const t of DENY) {
  const ok = isSafeRedirectTarget(t);
  if (ok) {
    console.error(`FAIL: expected DENY but got ALLOW for ${JSON.stringify(t)}`);
    failed++;
  }
}

if (failed > 0) {
  console.error(`\n${failed} redirect-safety assertion(s) failed.`);
  process.exit(1);
}

console.log(
  `[test-redirect-safety] OK — ${ALLOW.length} allow + ${DENY.length} deny cases pass`,
);
