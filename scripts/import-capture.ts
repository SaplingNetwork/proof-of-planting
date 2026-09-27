/**
 * Imports a zip exported by the field app.
 *
 *   node --experimental-strip-types scripts/import-capture.ts <package.zip>
 *
 * Checks the chain and every photo against it. If nothing is wrong, writes
 * capture.json and the photos to captures/<sessionId>/ (git-ignored: photos
 * and positions are personal data) and prints the reviewer's warnings. If
 * anything is wrong, prints the problems and writes nothing.
 *
 * Next step on a clean import: scripts/screen-capture.ts captures/<sessionId>
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Hasher } from "../src/capture.ts";
import { importZip } from "../src/capture-import.ts";
import { verifyEd25519 } from "../src/ed25519.ts";

const zipPath = process.argv[2];
if (!zipPath) {
  console.error("usage: import-capture.ts <package.zip>");
  process.exit(1);
}

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const report = await importZip(new Uint8Array(readFileSync(zipPath)), hash, verifyEd25519);

if (report.problems.length) {
  console.error("NOT IMPORTED — the package has problems:");
  for (const p of report.problems) console.error(`  - ${p}`);
  process.exit(1);
}

const pkg = report.pkg!;
const dir = join("captures", pkg.header.sessionId);
if (existsSync(join(dir, "capture.json"))) {
  console.error(`NOT IMPORTED — ${dir} already exists. Remove it first if you mean to replace it.`);
  process.exit(1);
}
mkdirSync(dir, { recursive: true });
for (const [name, bytes] of report.files) writeFileSync(join(dir, name), bytes);

const h = pkg.header;
console.log(`Imported to ${dir}`);
console.log(`  site ${h.site} · ${h.species} · mode ${h.mode}`);
console.log(`  ${pkg.entries.length} shot(s), ${report.files.size - 1} photo file(s), ${pkg.seal?.track.length ?? 0} track point(s)`);
console.log(`  tip ${pkg.tip}`);
console.log(`  signed: ${pkg.signature ? pkg.signature.wallet : "no"}`);
if (report.warnings.length) {
  console.log("\nFor the reviewer:");
  for (const w of report.warnings) console.log(`  - ${w}`);
}
