/**
 * Builds the month's field leaderboard from the packages the desk has imported
 * and writes it where the site publishes it.
 *
 *   node --experimental-strip-types scripts/leaderboard.ts [YYYY-MM] [events.json]
 *
 * Reads captures/<sessionId>/capture.json (written by import-capture.ts),
 * checks each package again — chain, photos on disk, both signatures — and
 * counts only those the event rule accepts (src/community.ts, tally). The
 * result goes to ../Sapling Network/sapling-v6/community.json; it is published
 * with the next site deploy, not by this script.
 *
 * A package that no longer verifies is named and left out, never counted:
 * the leaderboard feeds the Senior elections (whitepaper 12.2).
 */

import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { verifyPackage, type CapturePackage, type Hasher } from "../src/capture.ts";
import { COMMUNITY_SCHEMA, parseCommunity, tally, type CommunityFile } from "../src/community.ts";
import { verifyEd25519 } from "../src/ed25519.ts";
import { parseEvents } from "../src/events.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = join(HERE, "..", "..", "Sapling Network", "sapling-v6");
const month = process.argv[2] ?? new Date().toISOString().slice(0, 7);
const eventsPath = process.argv[3] ?? join(SITE, "events.json");

if (!/^\d{4}-\d{2}$/.test(month)) {
  console.error("usage: leaderboard.ts [YYYY-MM] [events.json]");
  process.exit(1);
}
if (!existsSync(eventsPath)) {
  console.error(`NOT WRITTEN — the events file is not at ${eventsPath}, so who may plant cannot be checked.`);
  process.exit(1);
}
const events = parseEvents(JSON.parse(readFileSync(eventsPath, "utf8")));

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const root = join(HERE, "..", "captures");
const accepted: CapturePackage[] = [];
let skipped = 0;
for (const id of existsSync(root) ? readdirSync(root) : []) {
  const file = join(root, id, "capture.json");
  if (!existsSync(file)) continue;
  const pkg = JSON.parse(readFileSync(file, "utf8")) as CapturePackage;
  const photo = async (name: string) => (existsSync(join(root, id, name)) ? new Uint8Array(readFileSync(join(root, id, name))) : null);
  const report = await verifyPackage(pkg, hash, photo, verifyEd25519);
  if (report.problems.length) {
    skipped++;
    console.log(`  left out ${id}: ${report.problems[0]}`);
    continue;
  }
  accepted.push(pkg);
}

const out: CommunityFile = { schema: COMMUNITY_SCHEMA, month, generated: new Date().toISOString(), leaderboard: await tally(accepted, events, month, hash) };
parseCommunity(out); // what is written must be what the app will accept
const target = join(SITE, "community.json");
writeFileSync(target, JSON.stringify(out, null, 2) + "\n");

console.log(`Leaderboard for ${month}: ${out.leaderboard.length} wallet(s) from ${accepted.length} verified package(s), ${skipped} left out.`);
for (const [i, r] of out.leaderboard.entries()) console.log(`  ${String(i + 1).padStart(2)}. ${r.wallet}  ${r.trees} trees, ${r.sessions} session(s), ${r.verified} verified`);
console.log(`Written to ${target}. Publish it with the next site deploy.`);
