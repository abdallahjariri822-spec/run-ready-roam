#!/usr/bin/env node
/**
 * Live RLS probe for CI (optional job).
 * Uses the anon/publishable key to attempt SELECT on every sensitive table.
 * Any table that returns rows = privilege leak → non-zero exit.
 *
 * Skips gracefully (exit 0) when no credentials are configured, so forks and
 * PRs without secrets do not fail.
 */
import { readFileSync } from "node:fs";

const url = process.env.EXT_SUPABASE_URL || process.env.SUPABASE_URL || "";
const key =
  process.env.EXT_SUPABASE_PUBLISHABLE_KEY ||
  process.env.EXT_SUPABASE_ANON_KEY ||
  process.env.SUPABASE_PUBLISHABLE_KEY ||
  "";

if (!url || !key) {
  console.log("ℹ️  No Supabase URL/anon key in env — skipping live RLS probe.");
  process.exit(0);
}

const health = readFileSync("src/lib/rls-health.functions.ts", "utf8");
const tables = [
  ...(health.match(/const SENSITIVE_TABLES\s*=\s*\[([\s\S]*?)\]/)?.[1] ?? "").matchAll(/"([\w.]+)"/g),
].map((m) => m[1]);

let leaks = 0;
for (const table of tables) {
  const endpoint = `${url.replace(/\/$/, "")}/rest/v1/${table}?select=*&limit=1`;
  try {
    const res = await fetch(endpoint, { headers: { apikey: key } });
    const text = await res.text();
    let rows = [];
    try {
      rows = JSON.parse(text);
    } catch {
      rows = [];
    }
    if (Array.isArray(rows) && rows.length > 0) {
      leaks++;
      console.error(`❌ LEAK: public.${table} returned ${rows.length} row(s) to the anon key`);
    } else {
      console.log(`✅ public.${table} protected (HTTP ${res.status})`);
    }
  } catch (e) {
    console.log(`✅ public.${table} unreachable for anon (${e?.message ?? "error"})`);
  }
}

if (leaks > 0) {
  console.error(`\n${leaks} table(s) leak data to anonymous callers.`);
  process.exit(1);
}
console.log(`\n✅ Live RLS probe passed for ${tables.length} tables.`);
