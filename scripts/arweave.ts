/**
 * Arweave storage credit: check it, buy it.
 *
 *   npm run arweave                 how much credit is left
 *   npm run arweave -- topup 0.05   buy credit with 0.05 SOL
 *
 * Paid in SOL through Turbo rather than in AR, because this project already
 * holds SOL and buying AR to publish a photograph is a step with no purpose.
 *
 * The key here pays for storage and nothing else. It is not the treasury —
 * that is a multisig needing two people — and it is not a minting key, because
 * minting is signed by the wallet in the browser. Keep a small balance on it.
 *
 *   SOLANA_KEY=.mint-key.json   which key pays
 */
import fs from "node:fs";
import { TurboFactory } from "@ardrive/turbo-sdk";

/* Windows'ta PowerShell npm.ps1'i calistirma politikasi yuzunden reddediyor;
   npm.cmd ayni isi yapiyor ve engellenmiyor. Onerilen komutun kullanicinin
   makinesinde calismamasi, mesajin kendisinde bir hata. */
const NPM = process.platform === "win32" ? "npm.cmd" : "npm";
const KEY = process.env.SOLANA_KEY ?? ".mint-key.json";
const cmd = process.argv[2] ?? "balance";

if (!fs.existsSync(KEY)) {
  console.error(`\n  No key at ${KEY}.`);
  console.error(`  Make one first:  ${NPM} run new-key -- ${KEY}\n`);
  process.exit(1);
}

const bs58 = (await import("bs58")).default;
const secret = Uint8Array.from(JSON.parse(fs.readFileSync(KEY, "utf8")));
const { Keypair } = await import("@solana/web3.js");
const address = Keypair.fromSecretKey(secret).publicKey.toBase58();

const turbo = TurboFactory.authenticated({
  privateKey: bs58.encode(secret),
  token: "solana",
});

/* Winston credits are the unit Turbo bills in; 1e12 of them is one AR's worth
   of storage. Printing the raw number alone tells nobody anything, so it is
   shown next to a figure a person can act on. */
async function showBalance() {
  const b = await turbo.getBalance();
  const winc = BigInt(b.winc ?? 0);
  console.log(`\n  key      ${KEY}`);
  console.log(`  address  ${address}`);
  console.log(`  credit   ${winc} winc  (~${(Number(winc) / 1e12).toFixed(4)} AR of storage)`);
  if (winc === 0n) {
    console.log(`\n  Empty. Buy some:  ${NPM} run arweave -- topup 0.05`);
  }
  return winc;
}

if (cmd === "balance") {
  await showBalance();
} else if (cmd === "topup") {
  const sol = Number(process.argv[3]);
  if (!isFinite(sol) || sol <= 0) {
    console.error(`\n  Usage: ${NPM} run arweave -- topup <SOL>\n`);
    process.exit(1);
  }
  const lamports = BigInt(Math.round(sol * 1e9));
  console.log(`\n  Paying ${sol} SOL from ${address}…`);
  try {
    const res = await turbo.topUpWithTokens({ tokenAmount: lamports });
    console.log(`  ✓ credited`);
    if (res?.id) console.log(`  tx ${res.id}`);
  } catch (e: any) {
    /* The usual cause is an empty wallet, and the SDK's message for that is
       not obvious, so the likely reason is said out loud. */
    console.error(`\n  Failed: ${e?.message ?? e}`);
    console.error(`  Check ${address} actually holds ${sol} SOL plus fees.`);
    process.exit(1);
  }
  await showBalance();
} else {
  console.error(`\n  Unknown command "${cmd}". Use balance or topup.\n`);
  process.exit(1);
}
console.log();
