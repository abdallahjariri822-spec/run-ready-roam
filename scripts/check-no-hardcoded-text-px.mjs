#!/usr/bin/env node
// يمنع أي استخدام لـ text-[Npx] الثابت داخل src/
// السياسة: استخدم text-fs-* (2xs..2xl) المعرَّفة في src/styles.css
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";

const ROOT = new URL("..", import.meta.url).pathname;
const SRC = join(ROOT, "src");
const EXTS = new Set([".ts", ".tsx", ".js", ".jsx"]);

// الأنماط الممنوعة:
//  - text-[Npx]  (أحجام ثابتة بالبكسل)
//  - text-xs / sm / base / lg / xl / 2xl.. 9xl  (سلّم Tailwind الافتراضي)
// السياسة: استخدم text-fs-2xs .. text-fs-2xl فقط.
const PATTERNS = [
  /text-\[\d+(?:\.\d+)?px\]/g,
  /(^|[^-\w])text-(?:xs|sm|base|lg|xl|2xl|3xl|4xl|5xl|6xl|7xl|8xl|9xl)\b/g,
];

/** ملفات مسموح لها استثناءً (تُوثَّق هنا فقط، بلا استثناءات متفرقة) */
const ALLOWLIST = new Set([
  // مثال: "src/lib/legacy-print.tsx",
]);

/** @type {{file:string; line:number; match:string; snippet:string}[]} */
const hits = [];

function walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) {
      if (name === "node_modules" || name.startsWith(".")) continue;
      walk(p);
    } else if (EXTS.has(p.slice(p.lastIndexOf("."))) && !p.endsWith(".d.ts")) {
      const rel = relative(ROOT, p);
      if (ALLOWLIST.has(rel)) continue;
      const src = readFileSync(p, "utf8");
      const lines = src.split("\n");
      lines.forEach((ln, i) => {
        for (const re of PATTERNS) {
          re.lastIndex = 0;
          const m = ln.match(re);
          if (m) hits.push({ file: rel, line: i + 1, match: m.join(", "), snippet: ln.trim().slice(0, 160) });
        }
      });
    }
  }
}

walk(SRC);

if (hits.length) {
  console.error("\n✖ ممنوع استخدام أحجام نصوص ثابتة داخل src/ (text-[Npx] أو text-xs/sm/base/lg/xl/2xl..)");
  console.error("  استخدم text-fs-2xs .. text-fs-2xl فقط (معرَّفة في src/styles.css)\n");
  for (const h of hits) {
    console.error(`  ${h.file}:${h.line}  →  ${h.match}`);
    console.error(`    ${h.snippet}`);
  }
  console.error(`\n${hits.length} مخالفة.\n`);
  process.exit(1);
}

console.log("✓ لا يوجد text-[Npx] ثابت داخل src/");
