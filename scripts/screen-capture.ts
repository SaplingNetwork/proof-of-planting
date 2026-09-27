/**
 * Screens an imported capture package for saplings.
 *
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *   node --experimental-strip-types scripts/screen-capture.ts <package-dir>
 *
 * <package-dir> holds capture.json (the package) and the photo files it names.
 * The package is verified first; a package with problems is not screened,
 * because a verdict about photos from a broken chain means nothing.
 *
 * The result is advice for the reviewer. It is printed, not written into the
 * record. Exit code 0 means every photo was screened; 2 means at least one
 * could not be, so a run that screened nothing never looks like a clean one.
 */

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";

import { verifyPackage, type CapturePackage, type Hasher } from "../src/capture.ts";
import { verifyEd25519 } from "../src/ed25519.ts";
import { screenPackage } from "../src/screen.ts";
import { workersAiClassifier } from "../src/screen-workers-ai.ts";

const dir = process.argv[2];
if (!dir) {
  console.error("usage: screen-capture.ts <package-dir>");
  process.exit(1);
}
const accountId = process.env.CLOUDFLARE_ACCOUNT_ID;
const apiToken = process.env.CLOUDFLARE_API_TOKEN;
if (!accountId || !apiToken) {
  console.error("CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN must be set (the token needs Workers AI: Read).");
  process.exit(1);
}

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const pkg = JSON.parse(readFileSync(join(dir, "capture.json"), "utf8")) as CapturePackage;

const checked = await verifyPackage(pkg, hash, undefined, verifyEd25519);
if (checked.problems.length) {
  console.error("The package does not verify, so it is not screened:");
  for (const p of checked.problems) console.error(`  - ${p}`);
  process.exit(1);
}

const report = await screenPackage(
  pkg,
  (file) => readFile(join(dir, file)),
  workersAiClassifier({ accountId, apiToken }),
  hash,
);

for (const r of report.results) {
  const v = r.verdict ? `${r.verdict.sapling.padEnd(7)} ${r.verdict.reason}` : `FAILED  ${r.error}`;
  console.log(`#${String(r.seq).padStart(3)}  ${r.file.padEnd(24)} ${v}`);
}
const c = report.counts;
console.log(`\nsapling: ${c.yes}   no sapling: ${c.no}   unclear: ${c.unclear}   not screened: ${c.failed}`);
if (report.warnings.length) {
  console.log("\nFor the reviewer:");
  for (const w of report.warnings) console.log(`  - ${w}`);
}
process.exit(c.failed ? 2 : 0);
