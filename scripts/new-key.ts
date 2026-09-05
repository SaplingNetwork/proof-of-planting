/**
 * Make a Solana keypair file without installing the Solana CLI.
 *
 *   node --experimental-strip-types scripts/new-key.ts .mint-key.json
 *   node --experimental-strip-types scripts/new-key.ts .mint-key.json --airdrop
 *
 * `solana-keygen` means installing a whole Rust toolchain to produce sixty-four
 * random bytes in a JSON array. @solana/web3.js is already a dependency here
 * and writes exactly the same format, so the file works with every script in
 * this repo and with the Solana CLI later if it ever gets installed.
 *
 * WHAT THESE KEYS ARE FOR
 * -----------------------
 * Two separate files, deliberately:
 *
 *   .mint-key.json    pays for Arweave uploads, nothing else
 *   .issuer-key.json  mints certificates into the certificate tree
 *
 * Keeping them apart means one leaked file does not hand over both the
 * storage balance and the power to issue certificates.
 *
 * Neither is the treasury — that is a Squads multisig and needs two people.
 *
 * The issuer key used to not exist: every certificate was signed by the
 * wallet in the browser. That stopped being workable. A signature is valid
 * for 150 blocks, devnet produces six a second, so the window is about 25
 * seconds — and the wallet was taking 36 seconds just to open its approval
 * screen. Underneath that timing problem sat a larger one: minting is not a
 * decision. The decision is made when a batch is published; every mint after
 * it is the mechanical execution of an allocation derived from the chain, and
 * asking a human to approve a thousand mechanical transactions adds no
 * judgement, only ways to fail.
 *
 * What the issuer key can do is bounded by what the chain says. Certificates
 * are only ever minted up to `trees paid for − certificates already held`,
 * both sides read from the chain, so it cannot issue one nobody paid for.
 * It cannot touch the treasury, the token, or a certificate someone already
 * holds. And anyone can check: the public ledger lists every order, and every
 * certificate is on chain to be counted against them.
 */
import fs from "node:fs";
import { Connection, Keypair, LAMPORTS_PER_SOL } from "@solana/web3.js";

const file = process.argv[2];
if (!file) {
  console.error("Usage: new-key.ts <file.json> [--airdrop]");
  process.exit(1);
}

/* Overwriting a keypair loses whatever it held, silently and permanently.
   There is no reason to ever want that by accident. */
if (fs.existsSync(file)) {
  console.error(`\n  ${file} already exists. Refusing to overwrite it.`);
  console.error("  Delete it yourself first if you really mean to replace it.");
  process.exit(1);
}

const kp = Keypair.generate();
fs.writeFileSync(file, JSON.stringify(Array.from(kp.secretKey)));

console.log(`\n  wrote    ${file}`);
console.log(`  address  ${kp.publicKey.toBase58()}`);

if (process.argv.includes("--airdrop")) {
  const rpc = process.env.RPC_URL ?? "https://api.devnet.solana.com";
  console.log(`\n  asking devnet for 1 SOL…`);
  try {
    const conn = new Connection(rpc, "confirmed");
    const sig = await conn.requestAirdrop(kp.publicKey, LAMPORTS_PER_SOL);
    await conn.confirmTransaction(sig, "confirmed");
    const bal = await conn.getBalance(kp.publicKey);
    console.log(`  balance  ${(bal / LAMPORTS_PER_SOL).toFixed(3)} SOL`);
  } catch (e: any) {
    /* The public faucet refuses often and for reasons outside this script.
       That is not a failure of the key, which is already written. */
    console.log(`  airdrop failed: ${e?.message ?? e}`);
    console.log(`  Try https://faucet.solana.com with the address above.`);
  }
}

/* Windows'ta PowerShell npm.ps1'i reddediyor; npm.cmd engellenmiyor.
   Onerilen komutun kullanicinin makinesinde calismamasi mesajin hatasidir. */
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
/* The advice has to match the file being made. It said "this key pays for
   Arweave uploads" for every key that was not the issuer, so the operations
   key announced itself as the storage payer on the day it was created — in a
   project that already had four addresses and someone trying to keep them
   straight. */
const issuer = /issuer/.test(file);
const arweave = /mint/.test(file);
if (!issuer && !arweave) {
  console.log(`
    Operations key. It signs anchors and mints. It is not the treasury and
    holds no SAPN, so fund it with a little SOL and nothing more: losing it
    should cost only what is on it.

    It is gitignored. Back it up somewhere only you can read.

    Write it into Sapling Network/CUZDANLAR.md before you forget what it was for.
  `);
} else console.log(issuer ? `
  This key issues certificates. Keep a small balance on it for fees.
  It is gitignored. Back it up somewhere only you can read — losing it
  means losing the authority to mint into the certificate tree.

  Next:  ${NPM} run create-tree          make the tree it mints into
` : `
  This key pays for Arweave uploads. Keep a small balance on it.
  It is gitignored. Back it up somewhere only you can read.

  Next:  ${NPM} run arweave              see the balance
         ${NPM} run arweave -- topup 0.05  buy storage credit
`);
