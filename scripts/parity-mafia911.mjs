#!/usr/bin/env node
/**
 * فحص تكافؤ Preview vs Production لداشبورد /mafia911
 * يستخدم endpoint /api/public/health الذي يُعيد count دون كشف PII.
 *
 * Usage:
 *   node scripts/parity-mafia911.mjs
 *   PREVIEW_URL=... PROD_URL=... node scripts/parity-mafia911.mjs
 */
const PREVIEW_URL = process.env.PREVIEW_URL || "https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app";
const PROD_URL = process.env.PROD_URL || "https://id-preview--ce260664-8565-43fc-8c3a-69101e044cf1.lovable.app";
const TIMEOUT_MS = 20_000;

async function probe(url) {
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(`${url.replace(/\/$/, "")}/api/public/health`, {
      signal: ctl.signal, headers: { accept: "application/json" },
    });
    const body = await res.json().catch(() => null);
    return {
      url, status: res.status,
      healthy: body?.status === "healthy",
      count: Number(body?.checks?.db?.count ?? -1),
      buildId: body?.build?.id ?? null,
      buildTime: body?.build?.time ?? null,
    };
  } finally { clearTimeout(t); }
}

const [preview, prod] = await Promise.all([probe(PREVIEW_URL), probe(PROD_URL)]);

const rows = [
  ["env", "url", "status", "healthy", "count", "build"],
  ["preview", preview.url, preview.status, preview.healthy, preview.count, `${(preview.buildId||"").slice(0,7)} @ ${preview.buildTime||"-"}`],
  ["prod", prod.url, prod.status, prod.healthy, prod.count, `${(prod.buildId||"").slice(0,7)} @ ${prod.buildTime||"-"}`],
];
for (const r of rows) console.log(r.join(" | "));

const parityCount = preview.count === prod.count && preview.count >= 0;
const parityBuild = !!preview.buildId && preview.buildId === prod.buildId;

console.log("");
console.log(parityCount ? `✅ count parity (${preview.count})` : `❌ count mismatch preview=${preview.count} prod=${prod.count}`);
console.log(parityBuild ? `✅ build parity (${preview.buildId?.slice(0,7)})` : `⚠️  build differs preview=${preview.buildId?.slice(0,7)} prod=${prod.buildId?.slice(0,7)} — انشر التحديث`);

if (!parityCount || !preview.healthy || !prod.healthy) process.exit(1);
