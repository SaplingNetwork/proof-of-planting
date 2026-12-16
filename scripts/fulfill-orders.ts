/**
 * Mint the certificates people have already paid for.
 *
 * Run this after a batch is planted and its evidence is published. It reads
 * the orders off the chain, works out what each buyer is still owed, and
 * mints that many certificates to them.
 *
 * IDEMPOTENCE
 * -----------
 * Running twice must not hand anyone a second certificate, and the obvious
 * way to guarantee that — a local file recording what was sent — is exactly
 * the kind of private ledger this project exists to avoid. So the script
 * derives it instead:
 *
 *     owed = trees they paid for  −  certificates our trees minted to them
 *
 * Both sides come from the chain, so the answer is the same no matter who
 * asks or how many times. A crashed half-finished run is simply resumed by
 * running it again; nothing has to be reconciled by hand.
 *
 * "Minted to them", not "held by them" (K1, 16 Dec 2026): a buyer who gives a
 * certificate away was still given it, and the DAS index that answered
 * "held" lags a fresh mint, so a second run soon after the first minted the
 * batch again. src/mint-history.ts reads it from the trees in
 * certificate-trees.json, and this script mints only into one of those.
 *
 *   KEYPAIR=.devnet-key.json MERKLE_TREE=<pubkey> \
 *     node --experimental-strip-types scripts/fulfill-orders.ts examples/batch.json
 *
 *   DRY_RUN=1  work out what is owed and print it, mint nothing
 */
import fs from "node:fs";
import { rpcUrl } from "../src/endpoints.ts";
import { Connection, PublicKey } from "@solana/web3.js";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { keypairIdentity, none, publicKey } from "@metaplex-foundation/umi";
import { mintToCollectionV1, mintV1, mplBubblegum } from "@metaplex-foundation/mpl-bubblegum";
import { assertValid, type BatchRecord } from "../src/schema.ts";
import { certificateName, type Purchase } from "../src/certificate.ts";
import { buildTokenMetadata, metadataUri, metadataFilename } from "../src/metadata.ts";
import { readManifest } from "../src/arweave-upload.ts";
import { allocate, perBuyer, type Order } from "../src/allocation.ts";
import { recordHash } from "../src/hash.ts";
import { detectNetwork, treasuryUsdcAccount, assertTreasuryAccount } from "../src/treasury.ts";
import { readOrders, readPriceFile, reportRefused } from "../src/order-read.ts";
import { jsonRpc, mintedByTrees } from "../src/mint-history.ts";
import { assertListedTree, certificateTrees } from "../src/certificate-trees.ts";

/* Hatalar yigin izi dokmeden, tek satirlik bir mesajla bitsin.
   Ayrica process.exit() yerine exitCode kullaniliyor: Windows'ta stdout
   bir dosyaya ya da boruya yonlendirilmisken ani cikis libuv'u
   dusuruyor ("Assertion failed: UV_HANDLE_CLOSING") ve cikis kodu 127
   oluyor -- yani "komut bulunamadi", tamamen yaniltici. Dogal sonlanma
   hem akisi bosaltiyor hem dogru kodu veriyor. */
process.on("uncaughtException", (e: any) => {
  console.error(`
✗ ${e?.message ?? e}`);
  process.exitCode = 1;
});

const RPC = rpcUrl();
const KEYPAIR = process.env.KEYPAIR ?? ".devnet-key.json";
/* The node says which chain it is on (genesis hash); its URL does not. */
const NET = await detectNetwork(RPC);
const IS_MAINNET = NET.name === "mainnet";

/* Without this every certificate lands in the wallet as a separate item, and
   a hundred trees look like a hundred pieces of clutter. Wallets group by
   collection; create one with create-collection.ts and pass it here. */
const COLLECTION = process.env.COLLECTION;
const DRY_RUN = process.env.DRY_RUN === "1";

/**
 * Alicilarin odedigi USDC hesabi.
 *
 * Elle yazilmiyor, sahipten turetiliyor. Once elle yaziliydi ve mainnet
 * satiri yanlisti: oradaki adres kasanin SAPN hesabiydi, 100M SAPN
 * tutuyordu. Bu betik onu USDC odemesi taramak icin kullaniyor, yani
 * mainnet'te hicbir odeme bulamayacak ve "kimse almamis" diyecekti.
 *
 * TREASURY_ATA ile elle gecilebiliyor, ama o durumda da asagidaki zincir
 * kontrolunden geciyor.
 */

const TREASURY_ATA = process.env.TREASURY_ATA ?? treasuryUsdcAccount(NET);

/* Where a certificate points, and why it matters which.

   A cNFT's URI is fixed at mint. Pointing it at the site ties every
   certificate ever issued to a domain being renewed, and to whoever holds that
   domain next. The metadata is published to Arweave as well, and that copy is
   what gets minted against. The site copy stays as a mirror -- identical
   bytes, so either verifies against the record. */
const CERTS_DIR = process.env.CERTS_DIR ?? "../Sapling Network/sapling-v6/certificates";
const ARWEAVE = (() => {
  try { return readManifest(CERTS_DIR); }
  catch (e: any) { console.error(`
✗ ${e.message}`); process.exit(1); }
})();

/** Arweave if we have it, the site otherwise. Mainnet refuses the fallback. */
function uriFor(batchId: string, usd: number): string {
  const entry = ARWEAVE[metadataFilename(batchId, usd)];
  return entry ? entry.url : metadataUri(batchId, usd);
}

/* Before TGE there is no market price, so the reference is the published
   sale price rather than an oracle reading nobody could reproduce later. */
const SAPN_PRICE_USD = Number(process.env.SAPN_PRICE_USD ?? 0.01);
const PRICE_REFERENCE = process.env.PRICE_REFERENCE ?? "Section 7 sale price ($0.01)";

const recordPath = process.argv[2];
if (!recordPath) {
  console.error("Usage: fulfill-orders.ts <batch-record.json>");
  process.exit(1);
}
const record: BatchRecord = JSON.parse(fs.readFileSync(recordPath, "utf8"));
assertValid(record);

/* A sponsorship is money paid, not trees planted. It is a valid record, so
   assertValid waves it through -- and it is the record sitting on the disk
   during the weeks between funding a partner and the partner planting, which
   is exactly when someone reaches for this script. Minting from it would
   hand out certificates for trees that are not in the ground, the one thing
   the sponsorship kind exists to prevent. anchor-batch.ts already refuses;
   the refusal belongs on every script that mints.

   The planting record written later carries `fulfils` pointing back here,
   and that record is the one to run this on. */
if (record.kind === "sponsorship") {
  console.error(
    `\n✗ ${record.batchId} is a sponsorship: nothing has been planted yet, ` +
    `so there is nothing to certify.\n` +
    `  Run this on the planting record that fulfils it, once there is one.`,
  );
  process.exit(1);
}

const merkleTree = process.env.MERKLE_TREE;
if (!merkleTree && !DRY_RUN) {
  console.error("MERKLE_TREE is required — create one with anchor-batch.ts first.");
  process.exit(1);
}
/* A tree the counting does not read would hide what was minted into it, and
   the next run would mint it again. */
if (merkleTree) assertListedTree(NET.name, merkleTree);

/* RECORD_URI used to be read here and handed to buildCertificate. Nothing in
   this script publishes the record URI any more — the metadata file carries it
   and is produced by publish-metadata — so reading the variable would only
   suggest it still changes something. It is still live in anchor-batch.ts. */

console.log(`\nNetwork   ${IS_MAINNET ? "MAINNET" : "devnet"}`);
console.log(`Batch     ${record.batchId} — ${record.treeCount} trees`);
console.log(`Hash      ${recordHash(record)}`);
console.log(`Treasury  ${TREASURY_ATA}`);
if (DRY_RUN) console.log(`Mode      dry run — nothing will be minted`);

// ---------------------------------------------------------------- orders
const conn = new Connection(RPC, "confirmed");
const treasury = new PublicKey(TREASURY_ATA);

/* Turetme dogru sahipten yapilmadiysa yine gecerli gorunen yanlis bir
   adres cikar. O yuzden taramadan once hesabin gercekten bekledigimiz
   USDC hesabi oldugu zincirden dogrulaniyor. Uymuyorsa duruyoruz --
   "siparis yok" demek, bakamadigimiz icin bos donmekten cok farkli. */
const treasuryInfo = await conn.getParsedAccountInfo(treasury);
const parsed: any = treasuryInfo.value?.data;
assertTreasuryAccount(
  TREASURY_ATA,
  parsed?.parsed?.info
    ? { mint: parsed.parsed.info.mint, owner: parsed.parsed.info.owner }
    : null,
  NET,
);
console.log(`  treasury account verified: holds USDC, owned by ${NET.treasuryOwner.slice(0, 8)}…`);

console.log(`\nReading orders…`);
/* The memo says how many trees and at what price; it proves neither was paid.
   readOrders (src/order-read.ts) counts an order only when the treasury's USDC
   account gained at least trees x unit in that transaction, at a price
   pricing.json published for that day, with the fee payer as the buyer; it
   reads the whole history and takes refunded orders out. */
const book = await readOrders(conn, treasury, NET.usdcMint, readPriceFile());
console.log(`  ${book.signatures.length} transactions, ${book.orders.length} order${book.orders.length === 1 ? "" : "s"} counted`);
if (book.refunded) console.log(`  ${book.refunded} order${book.refunded === 1 ? "" : "s"} refunded — not counted`);
reportRefused(book.refused);

const owedBy = new Map<string, number>();
/* Her siparis ayri tutuluyor, alici basina toplanmadan: bir parti kuyrugu
   karsilamadiginda kimin once hizmet alacagina kural karar veriyor ve o kural
   siparisin zamanina bakiyor. Toplarsak zaman kaybolur. */
const orders: Order[] = [];
/* The unit price comes from the buyer's own memo (checked against
   pricing.json above), not from a global setting: two people who bought at
   different prices must carry different yield caps, and Section 9.3 ties the
   cap to what that tree actually cost. */
const paidUnit = new Map<string, number>();
for (const o of book.orders) {
  owedBy.set(o.buyer, (owedBy.get(o.buyer) ?? 0) + o.trees);
  orders.push({ buyer: o.buyer, trees: o.trees, at: o.at, signature: o.signature });
  paidUnit.set(o.buyer, o.unitCents / 100);
}

console.log(`  ${owedBy.size} buyer${owedBy.size === 1 ? "" : "s"}`);

// ------------------------------------------------- certificates already minted
/* From every listed tree's own history, checked against each tree's mint
   counter; anything unreadable stops the run (src/mint-history.ts). An error
   counted as 0 would be "mint everything again". */
const TREES = certificateTrees(NET.name).map((t) => t.tree);
console.log(`\nReading what ${TREES.length} certificate tree${TREES.length === 1 ? "" : "s"} minted…`);
const history = await mintedByTrees(jsonRpc(RPC), TREES);
for (const t of history.perTree) console.log(`  ${t.tree.slice(0, 4)}…${t.tree.slice(-4)}  ${t.minted} minted`);

console.log(`\nWorking out what is still owed…`);
const work: { buyer: string; ordered: number; held: number; owed: number }[] = [];

for (const [buyer, ordered] of owedBy) {
  /* `held` keeps its name for allocate(): it now means "already minted to them". */
  const held = history.byOwner.get(buyer) ?? 0;
  const owed = Math.max(0, ordered - held);
  work.push({ buyer, ordered, held, owed });
  console.log(
    `  ${buyer.slice(0, 4)}…${buyer.slice(-4)}  ordered ${String(ordered).padStart(4)}` +
    `  minted ${String(held).padStart(4)}  owed ${String(owed).padStart(4)}`,
  );
}

const totalOwed = work.reduce((a, w) => a + w.owed, 0);

/* Bir parti kuyrugun tamamini karsilamadiginda betik eskiden duruyordu ve
   siradan durumu -- gunluk dikimden uzun bir kuyruk -- calistirilamaz
   kiliyordu. Artik parti kapsadigi kadarini kapatiyor: en eski siparis once,
   ve 75'lik bir siparis bu partiden 40, sonrakinden 35 alabiliyor.

   Ustune agac basilmiyor: kapasite kaydin treeCount'u, yani kanitlanmis
   dikim. Kanitlanmamis agaca sertifika cikmiyor. */
const plan = allocate(
  orders,
  work.map((w) => ({ buyer: w.buyer, certificates: w.held })),
  record.treeCount,
);
const share = perBuyer(plan);

console.log(`\n${totalOwed} certificate${totalOwed === 1 ? "" : "s"} owed`);
console.log(`  batch ${record.batchId} covers ${record.treeCount}`);

if (totalOwed === 0) {
  console.log("  Everyone is up to date.");
  process.exit(0);
}
if (plan.used === 0) {
  console.error("\nSTOP: this batch places no certificates. Check treeCount.");
  process.exit(1);
}

console.log(
  `\n${plan.used} to mint now, ${plan.stillOwed} still owed after` +
  (plan.spare > 0 ? `, ${plan.spare} planted but unclaimed` : ""),
);
for (const s of share) {
  console.log(`    ${s.buyer.slice(0, 4)}…${s.buyer.slice(-4)}  +${s.trees}`);
}

if (DRY_RUN) {
  console.log("\n  Dry run — nothing minted.");
  process.exit(0);
}

// ---------------------------------------------------------------- mint
const umi = createUmi(RPC).use(mplBubblegum());
umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(
  Uint8Array.from(JSON.parse(fs.readFileSync(KEYPAIR, "utf8"))),
)));
console.log(`\nMinting as ${umi.identity.publicKey}`);

/* A cNFT's URI is fixed at mint. The first devnet run pointed at a file that
   had not been published and produced certificates that are permanently blank
   -- nothing about them can be corrected. So every distinct price is checked
   for a live metadata file before a single tree is minted, and the run stops
   before touching the chain rather than after. */
const uris = new Set(
  share.map((sh) => uriFor(record.batchId, paidUnit.get(sh.buyer)!)),
);

/* On mainnet the site fallback is not acceptable: a certificate that outlives
   the domain it points at is the failure this project exists to prevent. */
if (IS_MAINNET) {
  const onSite = [...uris].filter((u) => !u.startsWith("https://arweave.net/"));
  if (onSite.length) {
    console.error(`
✗ metadata is not on Arweave:`);
    for (const u of onSite) console.error(`    ${u}`);
    console.error("    A cNFT's URI is fixed at mint. Minting against the site would tie every");
    console.error("    certificate to a domain renewal, permanently and unfixably.");
    console.error("    Run publish-metadata.ts with an Arweave key, then mint.");
    process.exit(1);
  }
}
for (const uri of uris) {
  const res = await fetch(uri, { method: "HEAD" }).catch(() => null);
  if (!res?.ok) {
    console.error(`\n✗ metadata not published: ${uri}`);
    console.error("    Run publish-metadata.ts and deploy before minting.");
    process.exit(1);
  }
}
console.log(`  ${uris.size} metadata file${uris.size === 1 ? "" : "s"} live`);

/* Sertifikanin "burayi kontrol et" baglantisi da yasamali. external_url
   /plant/ sayfasini gosteriyor; o sayfa henuz gizli bir adla yayimlandigi
   icin herkese acik adres 404 verebiliyor. Devnet'te bu bir test artigi,
   ana agda kalici bir kusur: adres mint aninda sabitleniyor.

   Bu yuzden yalnizca ana agda sart kosuluyor -- devnet denemeleri
   engellenmemeli, ama gercek bir sertifika kirik baglantiyla dogmamali. */
if (IS_MAINNET) {
  const page = buildTokenMetadata(record, {
    usd: share[0] ? paidUnit.get(share[0].buyer)! : 0,
    sapnPriceUsd: SAPN_PRICE_USD,
    reference: PRICE_REFERENCE,
  }).external_url;
  const res = await fetch(page, { method: "HEAD" }).catch(() => null);
  if (!res?.ok) {
    console.error(`
  STOP: the certificate's external_url is not reachable: ${page}`);
    console.error("    Publish that page before minting -- the URL is fixed at mint.");
    process.exit(1);
  }
  console.log("  external_url reachable");
}

let minted = 0;
for (const sh of share) {
  /* Bu partiden dusen pay basiliyor, alicinin toplam borcu degil. Ikisi
     karistirildiginda kanitlanmamis agaclara sertifika cikar. */
  const w = work.find((x) => x.buyer === sh.buyer)!;

  /* Never fall back to a constant. The price goes into a cNFT whose URI and
     attributes are fixed at mint, so a guess here records a price nobody paid
     and cannot be corrected afterwards. Every buyer in `work` came from a memo
     that parsed, so a miss is a bug in this script rather than a missing
     field, and it should stop the run instead of inventing a number. */
  const unitUsd = paidUnit.get(sh.buyer);
  if (unitUsd === undefined) {
    throw new Error(`no unit price parsed for ${sh.buyer} — refusing to mint a guessed price`);
  }

  for (let n = 1; n <= sh.trees; n++) {
    /* Numbering runs PER WALLET, not within the batch: it continues from what
       this buyer already holds, so two batches never both produce a "Tree 1"
       for the same person, and /plant can sort a wallet's certificates by it.

       This is why the name comes from certificateName rather than
       buildCertificate. buildCertificate numbers within the batch and rejects
       treeNumber > record.treeCount, which is right for anchor-batch but wrong
       here: a buyer holding 24 certificates receiving one tree from a 1-tree
       batch is number 25, and the check read that as "25 exceeds 1" and
       refused to mint. Only the name was ever used from it anyway — the
       published metadata comes from metadata.ts, keyed by batch and price.

       The batch can still never be over-minted; that limit is the allocation
       above, which is derived from record.treeCount. */
    const purchase: Purchase = {
      usd: unitUsd,
      sapnPriceUsd: SAPN_PRICE_USD,
      reference: PRICE_REFERENCE,
    };
    /* Metadata file, not the batch record — and keyed by what this buyer
       paid, so their certificate states their own yield basis. */
    const target = {
      name: certificateName(record.batchId, w.held + n),
      uri: uriFor(record.batchId, purchase.usd),
      sellerFeeBasisPoints: 0,
      creators: [{ address: umi.identity.publicKey, verified: false, share: 100 }],
    };

    await (COLLECTION
      ? mintToCollectionV1(umi, {
          leafOwner: publicKey(sh.buyer),
          merkleTree: publicKey(merkleTree!),
          collectionMint: publicKey(COLLECTION),
          metadata: { ...target, collection: { key: publicKey(COLLECTION), verified: false } },
        })
      : mintV1(umi, {
          leafOwner: publicKey(sh.buyer),
          merkleTree: publicKey(merkleTree!),
          metadata: { ...target, collection: none() },
        })).sendAndConfirm(umi);
    minted++;
  }
  console.log(`  ${sh.buyer.slice(0, 4)}…${sh.buyer.slice(-4)}  +${sh.trees}`);
}

console.log(`\n✓ ${minted} certificate${minted === 1 ? "" : "s"} minted`);
console.log(`  tree ${merkleTree}`);
