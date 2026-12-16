/**
 * Anchor a batch on-chain and mint its tree certificates.
 *
 * Two steps, both using Metaplex Bubblegum:
 *
 *   1. A Merkle tree is created once and holds many certificates. Its cost is
 *      paid up front and scales with capacity, not with how full it gets.
 *   2. Each tree in the batch gets one compressed NFT minted into it.
 *
 * Compression is what makes per-tree certificates affordable at all. An
 * ordinary NFT costs roughly 0.012 SOL in rent; a compressed one is a leaf in
 * a Merkle tree and costs a small fraction of a cent. Issuing 10,000 regular
 * NFTs would cost more than the trees themselves.
 *
 *   KEYPAIR=.devnet-key.json node --experimental-strip-types \
 *     scripts/anchor-batch.ts examples/batch.json
 */
import fs from "node:fs";
import bs58 from "bs58";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import {
  generateSigner,
  keypairIdentity,
  none,
  publicKey,
  transactionBuilder,
} from "@metaplex-foundation/umi";
import { createTree, mintToCollectionV1, mintV1, mplBubblegum } from "@metaplex-foundation/mpl-bubblegum";
import { assertValid, type BatchRecord } from "../src/schema.ts";
import { recordHash } from "../src/hash.ts";
import { anchorMemo, MEMO_PROGRAM_ID } from "../src/anchor.ts";
import { buildCertificate, type Purchase } from "../src/certificate.ts";
import { metadataUri } from "../src/metadata.ts";
import { detectNetwork } from "../src/treasury.ts";
import { assertListedTree } from "../src/certificate-trees.ts";
import { addCertificateTree } from "../src/certificate-trees-file.ts";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const KEYPAIR = process.env.KEYPAIR ?? ".devnet-key.json";
/* The node says which chain it is on (genesis hash); its URL does not. A
   mainnet node without "mainnet" in its address used to skip every lock below. */
const NET_NAME = (await detectNetwork(RPC)).name;
const IS_MAINNET = NET_NAME === "mainnet";

/* Without this every certificate lands in the wallet as a separate item, and
   a hundred trees look like a hundred pieces of clutter. Wallets group by
   collection; create one with create-collection.ts and pass it here. */
const COLLECTION = process.env.COLLECTION;

/**
 * Tree capacity. maxDepth 14 holds 16,384 certificates, which covers every
 * phase up to Phase 2 in one tree. Depth is fixed at creation — a tree cannot
 * grow later, so it is sized for the whole phase rather than the batch.
 */
const MAX_DEPTH = Number(process.env.MAX_DEPTH ?? 14);
const MAX_BUFFER = Number(process.env.MAX_BUFFER ?? 64);

const recordPath = process.argv[2];
if (!recordPath) {
  console.error("Usage: anchor-batch.ts <batch-record.json>");
  process.exit(1);
}

const record: BatchRecord = JSON.parse(fs.readFileSync(recordPath, "utf8"));
assertValid(record);

/* Mainnet is not a setting you reach by leaving RPC_URL from an earlier command
   in your shell. Anchoring cannot be undone, and records/ currently holds a
   batch whose coordinate lands in Iran and another in the Bering Sea — devnet
   tests, harmless there, permanent here.

   Three locks, because the accident has three shapes: the wrong network with
   the right record, the right network with a test record, and either of those
   signed by the key that only ever meant devnet. */
if (IS_MAINNET) {
  const refuse = (...lines: string[]) => {
    console.error("");
    for (const l of lines) console.error(l);
    console.error("");
    process.exit(2);
  };
  if (process.env.CONFIRM_MAINNET !== "1") {
    refuse(
      "Refusing to anchor on MAINNET without CONFIRM_MAINNET=1.",
      "This writes permanently and cannot be undone.",
    );
  }
  if (/^(devnet|test)[-_]|[-_](dev|test)[-_]/i.test(record.batchId)) {
    refuse(
      `Refusing to anchor ${record.batchId} on MAINNET: its id says it is a test.`,
      "Rename the batch if this really is a live planting.",
    );
  }
  if (KEYPAIR.includes("devnet")) {
    refuse(`Refusing to sign a MAINNET anchor with ${KEYPAIR}.`);
  }
}

const recordUri = process.env.RECORD_URI
  ?? `https://sapling.network/records/${record.batchId}.json`;

/* Section 9.3 needs the price on the certificate, and it cannot be added
   afterwards. Defaults match the published figures: $1.50 a tree (§8.1.1)
   valued against the §7 sale price. */
const purchase: Purchase = {
  usd: Number(process.env.PRICE_USD ?? 1.50),
  sapnPriceUsd: Number(process.env.SAPN_PRICE_USD ?? 0.01),
  reference: process.env.PRICE_REFERENCE ?? "Section 7 sale price ($0.01)",
};

console.log(`\nNetwork   ${IS_MAINNET ? "MAINNET" : "devnet"}  ${RPC.split("?")[0]}`);
console.log(`Batch     ${record.batchId} — ${record.treeCount} trees, ${record.species}`);
console.log(`Hash      ${recordHash(record)}`);
console.log(`Record    ${recordUri}`);

const umi = createUmi(RPC).use(mplBubblegum());
umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(
  Uint8Array.from(JSON.parse(fs.readFileSync(KEYPAIR, "utf8"))),
)));
console.log(`Signer    ${umi.identity.publicKey}`);

// ---------------------------------------------------------------- the anchor
/* The hash goes onto Solana in its own transaction, before anything is minted.
   Until now it reached the chain only through a certificate's metadata URI —
   three hops, and the middle one holds only where that URI is on Arweave. A
   memo costs about five thousand lamports and makes "anchored on Solana" mean
   what a reader assumes: one transaction, one comparison.

   It runs first deliberately. If minting fails halfway the batch is still
   anchored, and the record is still checkable; the reverse — certificates
   pointing at an unanchored record — is the state worth avoiding. */
const memo = anchorMemo(record);
if (process.env.SKIP_ANCHOR === "1") {
  console.log(`
Anchor    skipped (SKIP_ANCHOR=1)`);
} else {
  console.log(`
Anchoring ${memo}`);
  const anchored = await transactionBuilder()
    .add({
      instruction: {
        programId: publicKey(MEMO_PROGRAM_ID),
        keys: [],
        data: new TextEncoder().encode(memo),
      },
      signers: [],
      bytesCreatedOnChain: 0,
    })
    .sendAndConfirm(umi);
  const sig = bs58.encode(anchored.signature);
  console.log(`  tx        ${sig}`);
  console.log(`  explorer  https://explorer.solana.com/tx/${sig}${IS_MAINNET ? "" : "?cluster=devnet"}`);
}

/* Anchoring a record and issuing certificates are separate acts, and only the
   first costs almost nothing. A memo is five thousand lamports; a Merkle tree
   is rent on about thirty kilobytes, which on mainnet is most of a SOL.

   Without this, anchoring a record on a network with no tree yet would quietly
   create one — spending that rent to hold certificates nobody asked for. A
   sponsorship has none to issue by definition: the trees are not planted. */
if (process.env.ANCHOR_ONLY === "1" || record.kind === "sponsorship") {
  const why = record.kind === "sponsorship"
    ? "a sponsorship has no trees to certify yet"
    : "ANCHOR_ONLY=1";
  console.log("");
  console.log(`Stopping after the anchor — ${why}.`);
  console.log("No Merkle tree was created and nothing was minted.");
  console.log("");
  process.exit(0);
}

// ---------------------------------------------------------------- the tree
// Reuse an existing tree when one is given: capacity is bought up front, so
// creating a fresh tree per batch would waste most of what was paid for.
let merkleTree = process.env.MERKLE_TREE ? publicKey(process.env.MERKLE_TREE) : null;

if (!merkleTree) {
  const signer = generateSigner(umi);
  console.log(`\nCreating Merkle tree (depth ${MAX_DEPTH}, capacity ${2 ** MAX_DEPTH})...`);
  const builder = await createTree(umi, {
    merkleTree: signer,
    maxDepth: MAX_DEPTH,
    maxBufferSize: MAX_BUFFER,
    public: false,   // only this authority may mint into it
  });
  await builder.sendAndConfirm(umi);
  merkleTree = signer.publicKey;
  console.log(`  tree      ${merkleTree}`);
  console.log(`  reuse it: MERKLE_TREE=${merkleTree}`);
  /* Listed at once: certificates in an unlisted tree are not counted (K1). */
  addCertificateTree(NET_NAME, String(merkleTree), String(umi.identity.publicKey), "created by scripts/anchor-batch.ts");
  console.log(`  listed in certificate-trees.json: commit and publish it`);
} else {
  assertListedTree(NET_NAME, String(merkleTree));
  console.log(`\nUsing existing tree ${merkleTree}`);
}

// ---------------------------------------------------------------- mint
const limit = Number(process.env.LIMIT ?? record.treeCount);
const count = Math.min(limit, record.treeCount);
console.log(`\nMinting ${count} certificate${count === 1 ? "" : "s"}...`);

const started = Date.now();
for (let n = 1; n <= count; n++) {
  const cert = buildCertificate(record, n, recordUri, purchase);
  const target = { name: cert.name, uri: metadataUri(record.batchId, purchase.usd),
    sellerFeeBasisPoints: 0,
    creators: [{ address: umi.identity.publicKey, verified: false, share: 100 }] };

  await (COLLECTION
    ? mintToCollectionV1(umi, {
        leafOwner: umi.identity.publicKey,
        merkleTree,
        collectionMint: publicKey(COLLECTION),
        metadata: { ...target, collection: { key: publicKey(COLLECTION), verified: false } },
      })
    : mintV1(umi, {
    leafOwner: umi.identity.publicKey,
    merkleTree,
    metadata: { ...target, collection: none() },
  })).sendAndConfirm(umi);

  if (n === 1 || n % 10 === 0 || n === count) {
    console.log(`  ${String(n).padStart(4)} / ${count}   ${cert.name}`);
  }
}

const secs = ((Date.now() - started) / 1000).toFixed(1);
console.log(`\nDone in ${secs}s`);
console.log(`  tree     ${merkleTree}`);
console.log(`  explorer https://explorer.solana.com/address/${merkleTree}${IS_MAINNET ? "" : "?cluster=devnet"}`);
