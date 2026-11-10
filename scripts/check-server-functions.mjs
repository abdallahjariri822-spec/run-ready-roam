#!/usr/bin/env node
// Pre-publish verification: ensures critical server functions still exist as
// exports in the source tree so the production build's server-fn manifest
// includes them. Add new entries here when you introduce a critical fn.
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const REQUIRED = [
  { file: "src/lib/admin-registrations.functions.ts", exports: ["listClientRegistrationsFn", "getRegistrationCardHistoryFn"] },
  { file: "src/lib/admin-sessions.functions.ts",      exports: ["getAdminSessionStats", "listDashboardVisitors", "listRecentDevices", "listAdminUsers"] },
];

let failed = false;
for (const { file, exports } of REQUIRED) {
  const abs = resolve(process.cwd(), file);
  if (!existsSync(abs)) {
    console.error(`❌ Missing file: ${file}`);
    failed = true;
    continue;
  }
  const src = readFileSync(abs, "utf8");
  for (const name of exports) {
    const re = new RegExp(`export\\s+(const|function)\\s+${name}\\b`);
    if (!re.test(src)) {
      console.error(`❌ Missing export "${name}" in ${file}`);
      failed = true;
    }
  }
}

if (failed) {
  console.error("\nPre-publish server-function check FAILED. Fix the missing exports before publishing.");
  process.exit(1);
}
console.log("✅ Server-function exports verified.");
