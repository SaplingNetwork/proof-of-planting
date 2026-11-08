/**
 * Create the collection every certificate belongs to.
 *
 * WHY THIS EXISTS
 * ---------------
 * Certificates were being minted with no collection, so a wallet holding a
 * hundred trees showed a hundred separate items. Nobody wants that, and it
 * makes the collection look like spam rather than a record.
 *
 * A Metaplex collection is what wallets group by. With one, the same hundred
 * trees appear as a single entry that expands — per-tree identity intact,
 * every certificate still transferable on its own, just not scattered.
 *
 * ONE COLLECTION, NOT ONE PER BATCH
 * ---------------------------------
 * Grouping by batch would trade a hundred loose items for twenty groups,
 * which is barely better. The batch is already an attribute on every
 * certificate, so it stays findable without fragmenting the wallet.
 *
 * Run once. The address it prints goes into COLLECTION for every mint after.
 *
 *   KEYPAIR=.devnet-key.json node --experimental-strip-types \
 *     scripts/create-collection.ts
 */
import fs from "node:fs";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { generateSigner, keypairIdentity, percentAmount } from "@metaplex-foundation/umi";
import { createNft, mplTokenMetadata } from "@metaplex-foundation/mpl-token-metadata";
import { SITE } from "../src/metadata.ts";
import { detectNetwork } from "../src/treasury.ts";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const KEYPAIR = process.env.KEYPAIR ?? ".devnet-key.json";
/* The node says which chain it is on (genesis hash); its URL does not. */
const IS_MAINNET = (await detectNetwork(RPC)).name === "mainnet";
const SITE_URL = process.env.SITE ?? SITE;

const umi = createUmi(RPC).use(mplTokenMetadata());
umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(
  Uint8Array.from(JSON.parse(fs.readFileSync(KEYPAIR, "utf8"))),
)));

const mint = generateSigner(umi);

console.log(`\nNetwork    ${IS_MAINNET ? "MAINNET" : "devnet"}`);
console.log(`Authority  ${umi.identity.publicKey}`);
console.log(`Collection ${mint.publicKey}`);

if (IS_MAINNET) {
  console.log("\n⚠  MAINNET — this address is permanent once certificates point at it.");
  console.log("   8 seconds to cancel…");
  for (let i = 8; i > 0; i--) {
    process.stdout.write(`\r   ${i}… `);
    await new Promise((r) => setTimeout(r, 1000));
  }
  console.log("\r   continuing.\n");
}

await createNft(umi, {
  mint,
  name: "Sapling Network",
  symbol: "SAPLING",
  uri: `${SITE_URL}/certificates/collection.json`,
  sellerFeeBasisPoints: percentAmount(0),
  isCollection: true,
  /* Left mutable so the collection's own picture and description can be
     corrected. The certificates inside it are the immutable part; this is
     the folder they sit in, and a folder whose label can never be fixed is
     a liability rather than a guarantee. */
  isMutable: true,
}).sendAndConfirm(umi);

console.log(`\n✓ created`);
console.log(`  COLLECTION=${mint.publicKey}`);
console.log(`  explorer https://explorer.solana.com/address/${mint.publicKey}${IS_MAINNET ? "" : "?cluster=devnet"}`);
console.log(`\n  Publish ${SITE_URL}/certificates/collection.json before this shows up properly.`);
