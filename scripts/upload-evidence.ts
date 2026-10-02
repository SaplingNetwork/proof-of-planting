/**
 * Put evidence on Arweave, where it outlives us.
 *
 *   node --experimental-strip-types scripts/upload-evidence.ts photo.jpg
 *
 * WHY NOT JUST OUR OWN SITE
 * -------------------------
 * The project's whole claim is that a record on a public chain outlives the
 * organisation that wrote it. But until now we anchored the *hash* forever and
 * served the *bytes* from a domain rented by the year. Miss one renewal and
 * every certificate's evidence is gone, with the hash left pointing at
 * nothing. Arweave is paid once and stored by an endowment, which is the same
 * shape of promise the certificates already make.
 *
 * THE HASH MAKES THE LOCATION REPLACEABLE
 * ---------------------------------------
 * The record states a sha256 for every piece of evidence, so whoever fetches
 * it can prove the bytes are the ones that were anchored — from Arweave, from
 * our site, from a copy someone kept. That is why this can be added without
 * changing anything already minted: the same bytes hash the same everywhere.
 * The site keeps a mirror because a gateway can be slow; the record points at
 * the copy that will still be there.
 *
 * BEFORE YOU UPLOAD, LOOK AT THE PHOTOGRAPH
 * -----------------------------------------
 * Arweave has no delete. A face uploaded by mistake is public permanently, and
 * no erasure request can be honoured — which is a real problem under KVKK and
 * GDPR, not a theoretical one. Evidence should show the site, the saplings,
 * the measurements. Not the people. This script asks before it uploads.
 *
 *   ARWEAVE_KEY=arweave-key.json   an Arweave JWK
 *   SOLANA_KEY=.mint-key.json      or pay with SOL through Turbo
 *   DRY_RUN=1                      price it, upload nothing
 *   YES=1                          skip the confirmation prompt
 */
import fs from "node:fs";
import path from "node:path";
import readline from "node:readline/promises";
import { TurboFactory } from "@ardrive/turbo-sdk";
import { sha256File } from "../src/hash.ts";
import { hiddenMetadata } from "../src/photo-metadata.ts";

const file = process.argv[2];
if (!file) {
  console.error("Usage: upload-evidence.ts <file>");
  process.exit(1);
}
if (!fs.existsSync(file)) {
  console.error(`Not found: ${file}`);
  process.exit(1);
}

const DRY_RUN = process.env.DRY_RUN === "1";
const SITE_SRC = process.env.SITE_SRC ?? "../Sapling Network/sapling-v6";
const ARWEAVE_KEY = process.env.ARWEAVE_KEY ?? "arweave-key.json";
const SOLANA_KEY = process.env.SOLANA_KEY;

/* Before anything is copied: the mirror is public too. A phone's photograph
   carries the spot it was taken in its EXIF, and Arweave cannot forget it. */
const hidden = hiddenMetadata(fs.readFileSync(file));
if (hidden.length) {
  console.error(`\n  ${path.basename(file)} carries: ${hidden.join(", ")}`);
  console.error("  Stopped. Clean it first (scripts/clean-photo.ts), then use the clean copy's fingerprint.");
  process.exit(1);
}

const bytes = fs.statSync(file).size;
const hash = await sha256File(file);
const ext = path.extname(file).slice(1).toLowerCase() || "bin";

console.log(`\n  file    ${path.basename(file)}`);
console.log(`  size    ${(bytes / 1024).toFixed(1)} KB`);
console.log(`  sha256  ${hash}`);

/* The mirror is named after the hash, same as the Arweave copy is addressed by
   its own content. A photograph swapped without updating the record then 404s
   instead of quietly serving different bytes under the same name. */
const mirror = path.join(SITE_SRC, "evidence", `${hash}.${ext}`);
fs.mkdirSync(path.dirname(mirror), { recursive: true });
fs.copyFileSync(file, mirror);
console.log(`  mirror  ${mirror}`);

if (DRY_RUN) {
  console.log("\n  DRY RUN — mirrored locally, nothing uploaded.");
  console.log(`  Record URI would be:  https://arweave.net/<txid>`);
  process.exit(0);
}

if (process.env.YES !== "1") {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  console.log("\n  Arweave has no delete. Anything in this file is public permanently.");
  const answer = await rl.question("  Does it show any identifiable person? (yes/no) ");
  rl.close();
  if (!/^n/i.test(answer.trim())) {
    console.error("\n  Stopped. Crop or replace the photograph first.");
    process.exit(1);
  }
}

let turbo;
if (SOLANA_KEY && fs.existsSync(SOLANA_KEY)) {
  /* Paying in SOL rather than AR: this project already holds SOL and buying
     AR to publish a photograph is a step with no purpose. */
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(SOLANA_KEY, "utf8")));
  const bs58 = (await import("bs58")).default;
  turbo = TurboFactory.authenticated({ privateKey: bs58.encode(secret), token: "solana" });
  console.log("\n  paying with SOL");
} else if (fs.existsSync(ARWEAVE_KEY)) {
  turbo = TurboFactory.authenticated({
    privateKey: JSON.parse(fs.readFileSync(ARWEAVE_KEY, "utf8")),
  });
  console.log("\n  paying with AR");
} else {
  console.error(`\n  No key found. Set SOLANA_KEY or ARWEAVE_KEY.`);
  process.exit(1);
}

const balance = await turbo.getBalance();
console.log(`  credits ${balance.winc} winc`);

const res = await turbo.uploadFile({
  file,
  dataItemOpts: {
    tags: [
      { name: "Content-Type", value: `image/${ext === "jpg" ? "jpeg" : ext}` },
      /* Tagged so the batch it belongs to can be found from the upload itself,
         not only from our side of the link. */
      { name: "App-Name", value: "Sapling Network" },
      { name: "Sapling-Evidence-SHA256", value: hash },
    ],
  },
});

const uri = `https://arweave.net/${res.id}`;
console.log(`\n✓ uploaded`);
console.log(`  txid    ${res.id}`);
console.log(`  uri     ${uri}`);
console.log(`\n  Put this in the record's evidence entry:`);
console.log(`    { "type": "photo", "sha256": "${hash}", "uri": "${uri}" }`);
console.log(`\n  A gateway can take a few minutes to serve a new upload.`);
