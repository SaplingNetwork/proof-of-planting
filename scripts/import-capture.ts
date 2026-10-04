/**
 * Imports a zip exported by the field app.
 *
 *   node --experimental-strip-types scripts/import-capture.ts <package.zip> [events.json | --unlisted]
 *
 * Checks the chain and every photo against it, then whether the package counts
 * as a planting: recorded at a published event, inside its dates, by a wallet
 * that event allows (src/events.ts). If nothing is wrong, writes capture.json
 * and the photos to captures/<sessionId>/ (git-ignored: photos and positions
 * are personal data) and prints the reviewer's warnings. If anything is wrong,
 * prints the problems and writes nothing.
 *
 * The events file is the one the site publishes. It is read from the path
 * given, else from the site repository beside this one, else from
 * sapling.network. If it cannot be read the package is NOT imported: "could
 * not check who may plant" is not the same as "may plant".
 *
 * --unlisted imports a package without that check, for inspection only, and
 * says so; it does not make the package a planting.
 *
 * Next step on a clean import: scripts/screen-capture.ts captures/<sessionId>
 */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import type { Hasher } from "../src/capture.ts";
import { importZip } from "../src/capture-import.ts";
import { verifyEd25519 } from "../src/ed25519.ts";
import { authorize, parseEvents, type EventsFile } from "../src/events.ts";

const zipPath = process.argv[2];
const arg = process.argv[3];
if (!zipPath) {
  console.error("usage: import-capture.ts <package.zip> [events.json | --unlisted]");
  process.exit(1);
}
const unlisted = arg === "--unlisted";

const HERE = dirname(fileURLToPath(import.meta.url));
const SITE_COPY = join(HERE, "..", "..", "Sapling Network", "sapling-v6", "events.json");
const PUBLISHED = "https://sapling.network/events.json";

async function loadEvents(): Promise<{ file: EventsFile; from: string }> {
  const path = arg && !unlisted ? arg : existsSync(SITE_COPY) ? SITE_COPY : null;
  if (path) return { file: parseEvents(JSON.parse(readFileSync(path, "utf8"))), from: path };
  const res = await fetch(PUBLISHED);
  if (!res.ok) throw new Error(`${PUBLISHED}: HTTP ${res.status}`);
  return { file: parseEvents(await res.json()), from: PUBLISHED };
}

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const report = await importZip(new Uint8Array(readFileSync(zipPath)), hash, verifyEd25519);

const problems = [...report.problems];
let eventsFrom = "";
if (report.pkg && !unlisted) {
  try {
    const { file, from } = await loadEvents();
    eventsFrom = from;
    problems.push(...(await authorize(file, report.pkg, hash)));
  } catch (err) {
    problems.push(`the events file could not be read, so who may plant was not checked: ${(err as Error).message}`);
  }
}

if (problems.length) {
  console.error("NOT IMPORTED — the package has problems:");
  for (const p of problems) console.error(`  - ${p}`);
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
if (unlisted) {
  console.log("  NOT CHECKED AGAINST ANY EVENT (--unlisted): imported for inspection, not as a planting.");
} else {
  console.log(`  event: ${h.event!.id} — authorised (events file: ${eventsFrom})`);
  console.log(`  lead: ${pkg.lead ? pkg.lead.wallet : "not required for this event"}`);
}
if (report.warnings.length) {
  console.log("\nFor the reviewer:");
  for (const w of report.warnings) console.log(`  - ${w}`);
}
