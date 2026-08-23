/**
 * Write the badge metadata files a wallet will read.
 *
 * Same lesson as the certificates: an asset's URI has to resolve before the
 * asset points at it, so these are published and deployed first and minted
 * second. There is one file per tier, not per holder.
 *
 *   node --experimental-strip-types scripts/publish-badges.ts
 *
 *   OUT=../path      where to write (default ./public)
 *   SITE=https://…   base URL written into the files
 */
import fs from "node:fs";
import path from "node:path";
import { TIERS, badgeFilename, badgeMetadata } from "../src/badge.ts";
import { SITE } from "../src/metadata.ts";

const OUT = process.env.OUT ?? "public";
const SITE_URL = process.env.SITE ?? SITE;

const dir = path.join(OUT, "badges");
fs.mkdirSync(dir, { recursive: true });

console.log(`\nSite  ${SITE_URL}`);
console.log(`Out   ${dir}\n`);

for (const tier of TIERS) {
  const file = path.join(dir, badgeFilename(tier.id));
  const json = JSON.stringify(badgeMetadata(tier, SITE_URL), null, 2) + "\n";
  fs.writeFileSync(file, json);
  console.log(`  ${badgeFilename(tier.id).padEnd(16)} ${tier.name} — ${tier.trees} trees`);
}

console.log(`\n✓ ${TIERS.length} badge files written.`);
console.log("  Deploy the site before minting: an asset URI is fixed once it is on-chain.");
console.log(`  Each file expects an image at ${SITE_URL}/badges/<tier>.png`);
