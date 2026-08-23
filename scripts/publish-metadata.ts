/**
 * Write the files that make a certificate readable.
 *
 * Two documents come out, and they are not the same thing:
 *
 *   records/<batch>.json          the batch record — what gets verified
 *   certificates/<batch>-pNNN.json  token metadata — what wallets display
 *
 * Both have to be published before any certificate is minted against them.
 * A cNFT's URI is fixed at mint, so pointing it at a file that does not exist
 * yet produces a permanently blank certificate — which is exactly what the
 * first devnet run did.
 *
 *   node --experimental-strip-types scripts/publish-metadata.ts examples/batch.json
 *
 *   PRICES=1.75,2.00   write a metadata file for each price a buyer paid
 *   OUT=../path        where to write (default ./public)
 */
import fs from "node:fs";
import path from "node:path";
import { assertValid, type BatchRecord } from "../src/schema.ts";
import { canonicalize, recordHash } from "../src/hash.ts";
import type { Purchase } from "../src/certificate.ts";
import { buildCollectionMetadata, buildTokenMetadata, metadataFilename, SITE } from "../src/metadata.ts";

const OUT = process.env.OUT ?? "public";
const SITE_URL = process.env.SITE ?? SITE;
const SAPN_PRICE_USD = Number(process.env.SAPN_PRICE_USD ?? 0.01);
const PRICE_REFERENCE = process.env.PRICE_REFERENCE ?? "Section 7 sale price ($0.01)";

const prices = (process.env.PRICES ?? "1.75")
  .split(",")
  .map((p) => Number(p.trim()))
  .filter((p) => p > 0);

if (!prices.length) {
  console.error("PRICES must list at least one positive number.");
  process.exit(1);
}

const recordPath = process.argv[2];
if (!recordPath) {
  console.error("Usage: publish-metadata.ts <batch-record.json>");
  process.exit(1);
}

const record: BatchRecord = JSON.parse(fs.readFileSync(recordPath, "utf8"));
assertValid(record);

const recordsDir = path.join(OUT, "records");
const certsDir = path.join(OUT, "certificates");
fs.mkdirSync(recordsDir, { recursive: true });
fs.mkdirSync(certsDir, { recursive: true });

console.log(`\nBatch  ${record.batchId} — ${record.treeCount} trees`);
console.log(`Hash   ${recordHash(record)}`);
console.log(`Out    ${path.resolve(OUT)}`);

/* The record is written in its canonical form. Publishing a prettier variant
   would serve bytes that hash differently from the ones the certificates
   committed to, and every verification would fail for no visible reason. */
const recordFile = path.join(recordsDir, `${record.batchId}.json`);
fs.writeFileSync(recordFile, canonicalize(record));
console.log(`\n  records/${record.batchId}.json`);

for (const usd of prices) {
  const purchase: Purchase = { usd, sapnPriceUsd: SAPN_PRICE_USD, reference: PRICE_REFERENCE };
  const meta = buildTokenMetadata(record, purchase, SITE_URL);
  const name = metadataFilename(record.batchId, usd);
  fs.writeFileSync(path.join(certsDir, name), JSON.stringify(meta, null, 2));
  console.log(`  certificates/${name}   ($${usd.toFixed(2)} → ${meta.attributes.find(a => a.trait_type === "SAPN equivalent")?.value} SAPN)`);
}

/* The collection's own file. Rewritten every run: it is cheap, and a missing
   one leaves the wallet group unnamed and pictureless. */
fs.writeFileSync(
  path.join(certsDir, "collection.json"),
  JSON.stringify(buildCollectionMetadata(SITE_URL), null, 2),
);
console.log(`  certificates/collection.json`);

console.log(`\nPublish ${OUT}/ to ${SITE_URL} before minting against this batch.`);
console.log(`Verify:  curl -s ${SITE_URL}/records/${record.batchId}.json | sha256sum`);
