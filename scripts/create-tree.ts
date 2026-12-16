/**
 * Create the Merkle tree certificates are minted into.
 *
 *   ISSUER_KEY=.issuer-key.json DEPTH=14 \
 *     node --experimental-strip-types scripts/create-tree.ts
 *
 * One tree holds thousands of certificates, which is why a certificate costs
 * a fraction of a cent. You create it once; after that the same address is
 * reused for every batch. Capacity is fixed at creation and cannot be
 * increased, so the choice is made here and printed with its real cost.
 *
 * The tree is created `public: false`, meaning only this key may mint into
 * it. That is the point: a certificate is only worth something if not just
 * anyone can issue one.
 */
import { addCertificateTree } from "../src/certificate-trees-file.ts";
import fs from "node:fs";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { generateSigner, keypairIdentity } from "@metaplex-foundation/umi";
import { createTree, mplBubblegum } from "@metaplex-foundation/mpl-bubblegum";
import { detectNetwork } from "../src/treasury.ts";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const KEY = process.env.ISSUER_KEY ?? ".issuer-key.json";

/* Derinlik ile tampon serbestce eslesmiyor: zincir yalnizca belirli ciftleri
   kabul ediyor ve gecersiz bir cift islemi reddettiriyor. Tablo, tahmin
   yerine. Kapasite 2^derinlik. */
const SHAPES: Record<number, number> = {
  5: 8, 9: 16, 11: 32, 14: 64, 17: 64, 20: 64,
};

const depth = Number(process.env.DEPTH ?? 14);
const buffer = SHAPES[depth];
if (!buffer) {
  console.error(`Unsupported depth ${depth}. Choose one of: ${Object.keys(SHAPES).join(", ")}`);
  process.exit(1);
}

if (!fs.existsSync(KEY)) {
  console.error(`\n  No issuer key at ${KEY}.`);
  console.error(`  Make one first:  npm run new-key -- ${KEY} --airdrop`);
  process.exit(1);
}

const umi = createUmi(RPC).use(mplBubblegum());
umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(
  Uint8Array.from(JSON.parse(fs.readFileSync(KEY, "utf8"))),
)));

console.log(`\nNetwork   ${(await detectNetwork(RPC)).name === "mainnet" ? "MAINNET" : "devnet"}`);
console.log(`Issuer    ${umi.identity.publicKey}`);
console.log(`Capacity  ${(2 ** depth).toLocaleString("en-US")} certificates (depth ${depth}, buffer ${buffer})`);

/* Bakiye once kontrol ediliyor: agac kurma islemi kirayi pesin odiyor ve
   yetersiz bakiyede zincire yarim bir sey birakmadan, ama anlasilmaz bir
   hatayla duruyor. */
const balance = await umi.rpc.getBalance(umi.identity.publicKey);
const sol = Number(balance.basisPoints) / 1e9;
console.log(`Balance   ${sol.toFixed(4)} SOL`);
if (sol < 0.01) {
  console.error(`\n  Not enough SOL to pay the rent. Fund ${umi.identity.publicKey} first.`);
  process.exit(1);
}

const signer = generateSigner(umi);
console.log(`\nCreating…`);
await (await createTree(umi, {
  merkleTree: signer,
  maxDepth: depth,
  maxBufferSize: buffer,
  public: false,
})).sendAndConfirm(umi);

const after = Number((await umi.rpc.getBalance(umi.identity.publicKey)).basisPoints) / 1e9;
addCertificateTree((await detectNetwork(RPC)).name, String(signer.publicKey), String(umi.identity.publicKey), "created by scripts/create-tree.ts");
console.log(`\n✓ tree ${signer.publicKey}`);
console.log(`  listed in certificate-trees.json: commit and publish it`);
console.log(`  cost ${(sol - after).toFixed(4)} SOL`);
console.log(`\n  MERKLE_TREE=${signer.publicKey}`);
