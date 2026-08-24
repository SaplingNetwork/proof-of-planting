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
const pubkey = Keypair.fromSecretKey(secret).publicKey;
const address = pubkey.toBase58();

const turbo = TurboFactory.authenticated({
  privateKey: bs58.encode(secret),
  token: "solana",
});

/* Winston credits are the unit Turbo bills in; 1e12 of them is one AR's worth
   of storage. Printing the raw number alone tells nobody anything, so it is
   shown next to a figure a person can act on. */
/* Winston credits are what Turbo bills in and the number means nothing on
   its own. What matters is how many photographs it covers, so the balance
   is converted using Turbo's own price for a megabyte. */
const MB = 1024 * 1024;
let wincPerMb: bigint | null = null;
async function pricePerMb(): Promise<bigint> {
  if (wincPerMb === null) {
    const c = await TurboFactory.unauthenticated({ token: "solana" })
      .getUploadCosts({ bytes: [MB] });
    wincPerMb = BigInt(c[0].winc);
  }
  return wincPerMb;
}

async function showBalance() {
  const b = await turbo.getBalance();
  const winc = BigInt(b.winc ?? 0);
  console.log(`\n  key      ${KEY}`);
  console.log(`  address  ${address}`);
  const mb = Number(winc) / Number(await pricePerMb());
  console.log(`  credit   ${mb.toFixed(1)} MB of storage  (${winc} winc)`);
  console.log(`  that is  about ${Math.floor(mb / 3)} photographs at 3 MB each`);
  if (winc === 0n) {
    console.log(`\n  Empty. Buy some:  ${NPM} run arweave -- topup 0.01`);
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

  /* Bakiye once kontrol ediliyor. Yetersizse zincir simulasyonu
     "insufficient lamports 990000, need 8000000" gibi bir yigin dokuyor:
     dogru bilgi ama okunmasi gereken yerde degil ve ne yapilacagini
     soylemiyor. */
  const { Connection, LAMPORTS_PER_SOL } = await import("@solana/web3.js");
  const rpc = process.env.RPC_URL ?? "https://api.mainnet-beta.solana.com";
  const have = BigInt(await new Connection(rpc, "confirmed").getBalance(pubkey));
  const need = lamports + 10_000n;   /* islem ucreti icin pay */
  if (have < need) {
    console.error(`
  Not enough SOL on ${address}`);
    console.error(`    has   ${(Number(have) / LAMPORTS_PER_SOL).toFixed(6)} SOL`);
    console.error(`    needs ${(Number(need) / LAMPORTS_PER_SOL).toFixed(6)} SOL`);
    console.error(`
  This is MAINNET SOL, not devnet — Turbo takes payment there.`);
    console.error(`  Send some to that address and try again.
`);
    process.exit(1);
  }

  const gets = await TurboFactory.unauthenticated({ token: "solana" })
    .getWincForToken({ tokenAmount: Number(lamports) });
  const buysMb = Number(BigInt(gets.winc)) / Number(await pricePerMb());
  console.log(`  buys about ${buysMb.toFixed(0)} MB of permanent storage`);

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
