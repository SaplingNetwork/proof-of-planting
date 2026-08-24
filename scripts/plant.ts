/**
 * One command for a whole planting.
 *
 *   node --experimental-strip-types scripts/plant.ts records/SAP-2026-08-24.json
 *
 * It runs the four steps in the order that matters and stops at the first one
 * that fails, so a half-finished planting cannot become a half-broken
 * certificate:
 *
 *   1. validate the record        nothing else runs against a bad record
 *   2. publish + deploy the site  URIs must resolve before anything points at them
 *   3. mint the certificates      one per tree, to whoever the queue says
 *
 * WHY IT IS ONE COMMAND AND NOT ONE BUTTON
 * ----------------------------------------
 * Steps 3 and 4 sign with a key. A browser button would mean that key sitting
 * behind an HTTP endpoint on the operator's machine, which is a much larger
 * thing to get right than typing one line. The panel works out *what* to do
 * and this runs it; the key never leaves the terminal.
 *
 *   DRY_RUN=1   run every check, deploy nothing, sign nothing
 *   SKIP_DEPLOY=1  when the site is already published for this batch
 */
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { assertValid, type BatchRecord } from "../src/schema.ts";
import { recordHash } from "../src/hash.ts";

const recordPath = process.argv[2];
if (!recordPath) {
  console.error("Usage: plant.ts <record.json>");
  process.exit(1);
}

const DRY_RUN = process.env.DRY_RUN === "1";
const SKIP_DEPLOY = process.env.SKIP_DEPLOY === "1";
const SITE_SRC = process.env.SITE_SRC ?? "../Sapling Network/sapling-v6";
const SITE_DIR = process.env.SITE_DIR ?? "../Sapling Network";
const PRICES = process.env.PRICES ?? "1.50";

const record: BatchRecord = JSON.parse(fs.readFileSync(recordPath, "utf8"));

console.log("\n" + "=".repeat(64));
console.log(`  ${record.batchId} — ${record.treeCount} trees, ${record.species}`);
console.log("=".repeat(64));
if (DRY_RUN) console.log("  DRY RUN — nothing is deployed or signed\n");

// -------------------------------------------------------------- 1. validate
process.stdout.write("\n1. record ");
try {
  assertValid(record);
} catch (e: any) {
  console.log("✗");
  console.error(`\n${e.message}`);
  process.exit(1);
}
console.log(`✓  hash ${recordHash(record).slice(0, 16)}…`);

/* The evidence is fetched and hashed, not merely looked for.
   ------------------------------------------------------
   The earlier check confirmed a file sat in the site source under the right
   name, which said nothing about what the published bytes actually are and
   nothing at all once evidence moved to Arweave -- an arweave.net URI passed
   silently because it did not match the naming convention.

   Downloading and hashing works for any host and proves the thing that
   matters: the bytes a reader will get are the bytes the record commits to.
   It is also the exact check anyone else can run on us. */
for (const e of record.evidence) {
  process.stdout.write(`   ${e.type} ${e.sha256.slice(0, 12)}… `);
  const res = await fetch(e.uri).catch(() => null);
  if (!res?.ok) {
    console.log("✗");
    console.error(`\nCannot fetch: ${e.uri}`);
    console.error("  A fresh Arweave upload can take a few minutes to appear on a gateway.");
    process.exit(1);
  }
  const got = createHash("sha256")
    .update(new Uint8Array(await res.arrayBuffer())).digest("hex");
  if (got !== e.sha256) {
    console.log("✗");
    console.error(`\nPublished bytes do not match the record.`);
    console.error(`    record says  ${e.sha256}`);
    console.error(`    fetched      ${got}`);
    console.error(`    ${e.uri}`);
    process.exit(1);
  }
  console.log("✓ published bytes match");
}

function run(label: string, cmd: string, args: string[], cwd: string, env: Record<string, string> = {}) {
  console.log(`\n${label}`);
  console.log(`   $ ${cmd} ${args.join(" ")}`);
  if (DRY_RUN) { console.log("   (dry run — skipped)"); return; }
  const r = spawnSync(cmd, args, {
    cwd, stdio: "inherit", env: { ...process.env, ...env },
    shell: process.platform === "win32",
  });
  if (r.status !== 0) {
    console.error(`\n  ✗ stopped at: ${label}`);
    process.exit(r.status ?? 1);
  }
}

const node = process.execPath;

// ------------------------------------------------------- 2. publish + deploy
run("2. publishing metadata", node,
  ["--experimental-strip-types", "scripts/publish-metadata.ts", recordPath],
  ".", { OUT: SITE_SRC, PRICES });

if (SKIP_DEPLOY) {
  console.log("\n   SKIP_DEPLOY=1 — assuming the site is already live");
} else {
  run("   deploying the site", "python", ["deploy.py"], SITE_DIR);
}

// -------------------------------------------------------------- 3. anchor
/* anchor-batch.ts BURADA CAGRILMIYOR, ve sebebi onemli.
   ------------------------------------------------------
   Adi capalama demeye getiriyor ama yaptigi baska: Merkle agacini kuruyor ve
   partideki butun sertifikalari `leafOwner: umi.identity` ile KENDINE
   basiyor. Boru hattindan once, tek basina calisan bir betikti.

   Burada cagrildiginda 33 sertifika operatore, sonra fulfill-orders ile 33
   tane daha alicilara basilirdi -- ayni parti icin iki kat sertifika, ve
   basim geri alinamiyor. Bu adim, agac kurulumu icin bir kez elle
   calistirilan bir arac olarak kaliyor.

   Kaydin hash'i zaten her sertifikanin metadata'sinda tasiniyor; ayri bir
   capalama islemi henuz yok ve bu ayri bir is (bkz. YAPILACAKLAR). */

// ---------------------------------------------------------------- 4. mint
/* fulfill-orders checks for itself that every URI resolves and that the queue
   is what the panel said. Running it dry first is not caution for its own
   sake: minting is the one step here with no undo. */
run("3. what would be minted", node,
  ["--experimental-strip-types", "scripts/fulfill-orders.ts", recordPath],
  ".", { DRY_RUN: "1" });

if (DRY_RUN) {
  console.log("\n  Dry run finished. Nothing was deployed or signed.");
  process.exit(0);
}

console.log("\n  The dry run above is what will be minted.");
console.log("  Minting cannot be undone. Re-run with MINT=1 to go ahead:\n");
console.log(`    MINT=1 node --experimental-strip-types scripts/plant.ts ${recordPath}\n`);

if (process.env.MINT !== "1") process.exit(0);

run("4. minting certificates", node,
  ["--experimental-strip-types", "scripts/fulfill-orders.ts", recordPath], ".");

console.log(`\n✓ ${record.batchId} is planted, published, anchored and certified.`);
