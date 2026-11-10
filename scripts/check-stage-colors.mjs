#!/usr/bin/env node
/**
 * Guard test: ensures stage-color logic lives ONLY in src/lib/stage-colors.ts.
 *
 * For each target component, verifies:
 *  1. It imports from "@/lib/stage-colors" (single source of truth).
 *  2. It does NOT redeclare any stage-color symbol locally.
 *  3. It does NOT contain a stage-name -> color literal map.
 */
import { readFileSync, existsSync } from "node:fs";
import { resolve } from "node:path";

const TARGETS = [
  "src/components/admin-sidebar.tsx",
  "src/components/StageProgress.tsx",
  "src/routes/k3p8t5w-panel.tsx",
];

// Symbols exported by src/lib/stage-colors.ts that must never be redeclared.
const BANNED_LOCAL_DECLS = [
  "STAGE_COLORS",
  "STAGE_META",
  "CRITICAL_STAGES",
  "UI_STATE_COLORS",
  "stageColorFor",
  "getStageInfo",
  "getStageGradient",
  "getStageBadgeStyle",
  "getStagePulseProps",
  "getStageSegmentColor",
  "getUiStateColor",
];

// Stage identifiers — a literal map keyed by these = duplicated logic.
const STAGE_KEYS = [
  "form",
  "results",
  "plan",
  "payment",
  "otp",
  "card_confirm",
  "success",
];

const errors = [];

for (const rel of TARGETS) {
  const abs = resolve(process.cwd(), rel);
  if (!existsSync(abs)) {
    errors.push(`${rel}: file not found`);
    continue;
  }
  const src = readFileSync(abs, "utf8");

  // 1. Must import from stage-colors.
  if (!/from\s+["']@\/lib\/stage-colors["']/.test(src) &&
      !/from\s+["'][^"']*lib\/stage-colors["']/.test(src)) {
    errors.push(`${rel}: missing import from "@/lib/stage-colors"`);
  }

  // 2. No local redeclaration of centralized symbols.
  for (const name of BANNED_LOCAL_DECLS) {
    const re = new RegExp(
      `(?:^|\\n)\\s*(?:export\\s+)?(?:const|let|var|function)\\s+${name}\\b`,
    );
    if (re.test(src)) {
      errors.push(`${rel}: redeclares "${name}" locally (must come from stage-colors.ts)`);
    }
  }

  // 3. Look for object literal maps keyed by 2+ stage identifiers on the same object.
  //    Heuristic: within any {...} block, count distinct stage keys used as keys.
  const objBlocks = src.match(/\{[^{}]*\}/g) ?? [];
  for (const block of objBlocks) {
    let hits = 0;
    for (const k of STAGE_KEYS) {
      const kRe = new RegExp(`["']?${k}["']?\\s*:`);
      if (kRe.test(block)) hits++;
    }
    if (hits >= 3) {
      errors.push(
        `${rel}: contains an inline stage->value map (keys: ${STAGE_KEYS.filter((k) =>
          new RegExp(`["']?${k}["']?\\s*:`).test(block),
        ).join(", ")}) — move it into stage-colors.ts`,
      );
      break;
    }
  }
}

if (errors.length) {
  console.error("❌ stage-colors guard failed:\n");
  for (const e of errors) console.error("  - " + e);
  process.exit(1);
}

console.log("✅ stage-colors guard passed: no duplicated stage-color logic in", TARGETS.length, "files.");
