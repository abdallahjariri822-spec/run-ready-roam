#!/usr/bin/env node
/**
 * Smoke test: verify /mafia911 dashboard has at least SMOKE_MIN_CARDS registrations.
 *
 * Usage:
 *   SMOKE_URL=https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app SMOKE_MIN_CARDS=6 node scripts/smoke-test-mafia911.mjs
 *
 * Uses the public health endpoint (/api/public/health) which returns a count
 * without exposing any PII. Also verifies the /mafia911 HTML shell responds
 * with cache-control: no-store so fresh deploys are visible immediately.
 */

const SMOKE_URL = process.env.SMOKE_URL || process.argv[2] || "https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app";
const MIN_CARDS = Number(process.env.SMOKE_MIN_CARDS || 6);
const TIMEOUT_MS = 20_000;

function log(step, ok, detail) {
  const mark = ok ? "✅" : "❌";
  console.log(`${mark} ${step}${detail ? ` — ${detail}` : ""}`);
}

async function fetchJson(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { signal: ctl.signal, headers: { accept: "application/json" } });
    const body = await res.json().catch(() => null);
    return { res, body };
  } finally {
    clearTimeout(t);
  }
}

let failed = false;

// 1. Health + count
const healthUrl = `${SMOKE_URL.replace(/\/$/, "")}/api/public/health`;
try {
  const { res, body } = await fetchJson(healthUrl);
  const ok = res.ok && body?.status === "healthy";
  log(`health ${healthUrl}`, ok, `status=${res.status} db.ok=${body?.checks?.db?.ok} count=${body?.checks?.db?.count}`);
  if (!ok) failed = true;
  const count = Number(body?.checks?.db?.count ?? 0);
  const enough = count >= MIN_CARDS;
  log(`registrations count >= ${MIN_CARDS}`, enough, `actual=${count}`);
  if (!enough) failed = true;
} catch (e) {
  log(`health ${healthUrl}`, false, String(e?.message || e));
  failed = true;
}

// 2. HTML shell cache-control
const pageUrl = `${SMOKE_URL.replace(/\/$/, "")}/mafia911`;
try {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  const res = await fetch(pageUrl, { signal: ctl.signal, redirect: "manual" });
  clearTimeout(t);
  const cc = res.headers.get("cache-control") || "";
  const ok = res.status < 500 && /no-store/i.test(cc);
  log(`shell ${pageUrl}`, ok, `status=${res.status} cache-control="${cc}"`);
  if (!ok) failed = true;
} catch (e) {
  log(`shell ${pageUrl}`, false, String(e?.message || e));
  failed = true;
}

if (failed) {
  console.error("\n❌ Smoke test FAILED");
  process.exit(1);
}
console.log("\n✅ Smoke test passed");
