#!/usr/bin/env node
// Regression guard: the public beacon-patch endpoint MUST strip placeholder
// identity values before writing, otherwise strings like "زائر" / "غير محدد"
// will overwrite real captured names/phones. Also sanity-check the shared
// helper still exports the expected surface.
import { readFileSync, existsSync } from "node:fs";

const failures = [];

const beaconPath = "src/routes/api/public/registration-beacon-patch.ts";
if (!existsSync(beaconPath)) {
  failures.push(`Missing file: ${beaconPath}`);
} else {
  const src = readFileSync(beaconPath, "utf8");
  if (!/stripPlaceholderIdentityFields/.test(src)) {
    failures.push(
      `${beaconPath} must call stripPlaceholderIdentityFields() before update()`,
    );
  }
  if (!/@\/lib\/identity-placeholders/.test(src)) {
    failures.push(
      `${beaconPath} must import from @/lib/identity-placeholders`,
    );
  }
}

const helperPath = "src/lib/identity-placeholders.ts";
if (!existsSync(helperPath)) {
  failures.push(`Missing file: ${helperPath}`);
} else {
  const src = readFileSync(helperPath, "utf8");
  for (const needle of [
    "زائر",
    "غير محدد",
    "PROTECTED_IDENTITY_FIELDS",
    "stripPlaceholderIdentityFields",
    "full_name",
    "phone",
    "national_id",
    "card_holder",
  ]) {
    if (!src.includes(needle)) {
      failures.push(`${helperPath} missing required token: ${needle}`);
    }
  }
}

if (failures.length) {
  console.error("❌ identity-placeholder guard check FAILED:");
  for (const f of failures) console.error("  - " + f);
  process.exit(1);
}
console.log("✅ identity-placeholder guard intact");
