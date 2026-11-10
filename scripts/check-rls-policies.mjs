#!/usr/bin/env node
/**
 * CI guard: static validation of supabase/rls-policies.sql.
 *
 * Verifies for every sensitive table declared in src/lib/rls-health.functions.ts:
 *   1. the table appears in the policy file,
 *   2. RLS is enabled for it (directly or via the admin-only DO block),
 *   3. no SELECT rights are granted to anon/authenticated,
 *   4. no policy allows anon/authenticated to SELECT / UPDATE-all it.
 *
 * This runs offline (no DB credentials) so it can gate every PR.
 * The live probe (scripts/rls-live-probe.mjs) complements it when secrets exist.
 */
import { readFileSync } from "node:fs";

const POLICY_FILE = "supabase/rls-policies.sql";
const HEALTH_FILE = "src/lib/rls-health.functions.ts";

const sql = readFileSync(POLICY_FILE, "utf8");
const health = readFileSync(HEALTH_FILE, "utf8");

const listMatch = health.match(/const SENSITIVE_TABLES\s*=\s*\[([\s\S]*?)\]/);
if (!listMatch) {
  console.error(`❌ Could not read SENSITIVE_TABLES from ${HEALTH_FILE}`);
  process.exit(1);
}
const tables = [...listMatch[1].matchAll(/"([\w.]+)"/g)].map((m) => m[1]);
if (tables.length === 0) {
  console.error("❌ SENSITIVE_TABLES is empty — the RLS probe would check nothing.");
  process.exit(1);
}

// Tables covered by the generic admin-only DO block (RLS on, zero policies).
const adminBlock = sql.split("2. ADMIN-ONLY TABLES")[1]?.split("3. ADMIN VIEWS")[0] ?? "";
const adminOnly = new Set([...adminBlock.matchAll(/'(\w+)'/g)].map((m) => m[1]));

const problems = [];

for (const t of tables) {
  const inFile = sql.includes(`public.${t}`) || adminOnly.has(t);
  if (!inFile) {
    problems.push(`table "${t}" is probed for leaks but has no entry in ${POLICY_FILE}`);
    continue;
  }

  const rlsEnabled =
    adminOnly.has(t) ||
    new RegExp(`ALTER\\s+TABLE\\s+public\\.${t}\\s+ENABLE\\s+ROW\\s+LEVEL\\s+SECURITY`, "i").test(sql);
  if (!rlsEnabled) problems.push(`table "${t}" never gets ENABLE ROW LEVEL SECURITY`);

  // Grants: SELECT must never be handed to anon/authenticated.
  const grantRe = new RegExp(`GRANT\\s+([\\w,\\s]+?)\\s+ON\\s+public\\.${t}\\s+TO\\s+([\\w,\\s]+)`, "gi");
  for (const m of sql.matchAll(grantRe)) {
    const privs = m[1].toUpperCase();
    const roles = m[2].toLowerCase();
    const publicRole = roles.includes("anon") || roles.includes("authenticated");
    if (!publicRole) continue;
    if (privs.includes("SELECT") || privs.includes("ALL")) {
      problems.push(`table "${t}": GRANT ${privs.trim()} TO ${roles.trim()} exposes reads to public roles`);
    }
  }

  // Policies: no SELECT policy for anon/authenticated on sensitive tables.
  const policyRe = new RegExp(
    `ON\\s+public\\.${t}\\s+FOR\\s+(\\w+)\\s+TO\\s+(anon|authenticated)`,
    "gi",
  );
  for (const m of sql.matchAll(policyRe)) {
    const cmd = m[1].toUpperCase();
    if (cmd === "SELECT" || cmd === "ALL" || cmd === "DELETE") {
      problems.push(`table "${t}": policy FOR ${cmd} TO ${m[2]} is not allowed on a sensitive table`);
    }
  }
}

// Global sanity: the file must not grant blanket rights on the schema.
if (/GRANT\s+ALL\s+ON\s+ALL\s+TABLES\s+IN\s+SCHEMA\s+public\s+TO\s+(anon|authenticated)/i.test(sql)) {
  problems.push("blanket GRANT ALL ON ALL TABLES IN SCHEMA public to a public role");
}

if (problems.length) {
  console.error("❌ RLS policy check FAILED:\n");
  for (const p of problems) console.error("  • " + p);
  process.exit(1);
}
console.log(`✅ RLS policies verified for ${tables.length} sensitive tables.`);
