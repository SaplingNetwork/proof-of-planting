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
 * WHAT THIS KEY IS FOR
 * --------------------
 * Paying for Arweave uploads, and nothing else. Keep a small balance on it.
 * It is not the treasury — that is a Squads multisig and needs two people.
 * It is not the minting key either: minting is signed by the wallet in the
 * browser, so no key on this machine can issue a certificate.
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
console.log(`
  This key pays for Arweave uploads. Keep a small balance on it.
  It is gitignored. Back it up somewhere only you can read.

  Next:  ${NPM} run arweave              see the balance
         ${NPM} run arweave -- topup 0.05  buy storage credit
`);
