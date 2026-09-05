/**
 * Mint the forest badges wallets have earned.
 *
 * Run after fulfill-orders, on whatever cadence suits — nothing here is
 * time-sensitive and running it more often changes nothing.
 *
 * WHY THE BADGE IS AN MPL CORE ASSET AND NOT A COMPRESSED ONE
 * ----------------------------------------------------------
 * The certificates are compressed because there is one per tree and there
 * will be millions. Badges are a handful per wallet, so compression buys
 * almost nothing — and it costs a great deal here, because making a
 * compressed asset non-transferable needs a Core collection with a permanent
 * freeze delegate, a V2 tree, and a per-asset proof fetched from an indexer.
 * A Core asset is soulbound at creation in one instruction.
 *
 * SOULBOUND, AND PERMANENTLY SO
 * -----------------------------
 * The asset is created with PermanentFreezeDelegate { frozen: true } whose
 * authority is None. Frozen means it cannot be transferred; an authority of
 * None means nobody — including us — can ever thaw it. That is the point: a
 * badge saying "this wallet funded a thousand trees" stops being true the
 * moment it can be sold, and an unlock we could perform is a promise we
 * could be pressured to break.
 *
 * IDEMPOTENCE
 * -----------
 * Same rule as fulfill-orders: what to mint is derived from the chain, never
 * from a note kept locally.
 *
 *     owed = tiers earned  −  badges already held
 *
 *   KEYPAIR=.devnet-key.json COLLECTION=<cert collection> \
 *     node --experimental-strip-types scripts/mint-badges.ts
 *
 *   DRY_RUN=1  print what would be minted, mint nothing
 */
import fs from "node:fs";
import { networkFor, treasuryUsdcAccount } from "../src/treasury.ts";
import { Connection, PublicKey } from "@solana/web3.js";
import { createUmi } from "@metaplex-foundation/umi-bundle-defaults";
import { generateSigner, keypairIdentity, publicKey } from "@metaplex-foundation/umi";
import { create, mplCore } from "@metaplex-foundation/mpl-core";
import { TIERS, badgeUri, qualifyingTrees, tiersOwed } from "../src/badge.ts";
import { SITE } from "../src/metadata.ts";

const RPC = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const DAS = process.env.DAS_URL
  ?? "https://devnet.helius-rpc.com/?api-key=7b9de338-bf4b-4044-8f6e-db9590231f43";
const KEYPAIR = process.env.KEYPAIR ?? ".devnet-key.json";
const IS_MAINNET = /mainnet/i.test(RPC);
const NET = networkFor(RPC);
const SITE_URL = process.env.SITE ?? SITE;
const DRY_RUN = process.env.DRY_RUN === "1";

/* Derived, not written down.
   ---------------------------
   These two were hardcoded, and the pair did not describe the same thing: the
   mainnet address was the treasury's SAPN account while the devnet one was its
   USDC account. What this scans for is payment memos, and Section 8.1 lets a
   buyer pay in either — so on mainnet every USDC purchase would have been
   invisible here and no badge would ever have minted for one.

   fulfill-orders derives the address from treasury.ts instead of repeating it,
   which is why it did not have the same problem. This now does the same. */
const TREASURY_ATA = process.env.TREASURY_ATA ?? treasuryUsdcAccount(NET);

const MEMO_RE = /sapling:plant:v1\s+trees=(\d+)\s+unit=([\d.]+)/;

console.log(`\nNetwork   ${IS_MAINNET ? "MAINNET" : "devnet"}  ${RPC.split("?")[0]}`);
console.log(`Site      ${SITE_URL}`);
if (DRY_RUN) console.log("Mode      DRY RUN — nothing will be minted");

// ------------------------------------------------------- what was funded
const conn = new Connection(RPC, "confirmed");

console.log("\nReading orders…");
const sigs = await conn.getSignaturesForAddress(new PublicKey(TREASURY_ATA), { limit: 1000 });
const paid = sigs.filter((s) => !s.err && s.memo && MEMO_RE.test(s.memo));
console.log(`  ${sigs.length} transactions, ${paid.length} carrying an order`);

/** wallet → trees it has paid for */
const funded = new Map<string, number>();

/* One at a time rather than getParsedTransactions in batches. Batching is
   fewer round trips, but it is a JSON-RPC batch request and the free tiers
   refuse it from both directions: Helius returns 403 ("batch requests are
   only available for paid plans") and the public endpoint returns 429. A
   script that only runs on a paid plan is a script that stops working the
   day a key expires. */
for (const s of paid) {
  const tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
  if (!tx || tx.meta?.err) continue;
  const buyer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toString();
  if (!buyer) continue;
  const m = MEMO_RE.exec(s.memo!);
  if (!m) continue;
  funded.set(buyer, (funded.get(buyer) ?? 0) + parseInt(m[1], 10));
}
console.log(`  ${funded.size} wallet${funded.size === 1 ? " has" : "s have"} funded trees`);

// ------------------------------------------------- what they still hold
async function das(method: string, params: unknown): Promise<any> {
  const res = await fetch(DAS, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: "sapling", method, params }),
  });
  const json = await res.json();
  if (json.error) throw new Error(`${method}: ${json.error.message}`);
  return json.result;
}

/** Certificates a wallet holds now — not what was minted to it once. */
async function certificatesHeld(owner: string): Promise<number> {
  const r = await das("searchAssets", { ownerAddress: owner, compressed: true, limit: 1000 });
  return (r.items ?? []).filter((a: any) =>
    typeof a?.content?.metadata?.name === "string" && /Tree \d+/.test(a.content.metadata.name),
  ).length;
}

/** Badge tier ids already in the wallet, read from the badge's own name. */
async function badgesHeld(owner: string): Promise<string[]> {
  const r = await das("searchAssets", { ownerAddress: owner, limit: 1000 });
  const names: string[] = (r.items ?? [])
    .map((a: any) => a?.content?.metadata?.name)
    .filter((n: unknown): n is string => typeof n === "string");
  return TIERS.filter((t) => names.includes(`Sapling ${t.name}`)).map((t) => t.id);
}

console.log("\nWorking out what has been earned…");

interface Work { wallet: string; qualifying: number; owed: ReturnType<typeof tiersOwed>; }
const work: Work[] = [];

for (const [wallet, trees] of funded) {
  const held = await certificatesHeld(wallet);
  const qualifying = qualifyingTrees(trees, held);
  const owed = tiersOwed(qualifying, await badgesHeld(wallet));
  work.push({ wallet, qualifying, owed });

  const short = `${wallet.slice(0, 4)}…${wallet.slice(-4)}`;
  const note = trees !== held ? `  (funded ${trees}, holds ${held})` : "";
  console.log(
    `  ${short}  qualifying ${String(qualifying).padStart(5)}` +
    `  owed ${owed.map((t) => t.name).join(", ") || "—"}${note}`,
  );
}

const total = work.reduce((a, w) => a + w.owed.length, 0);
console.log(`\n  ${total} badge${total === 1 ? "" : "s"} to mint`);
if (total === 0) { console.log("\nNothing to do."); process.exit(0); }

// ------------------------------------------------------- URIs must exist
/* Learned the hard way on the certificates: an asset pointing at a file that
   is not published yet is permanently broken, because the URI is fixed once
   it is on-chain. So every URI is checked before anything is minted. */
const uris = new Set(work.flatMap((w) => w.owed.map((t) => badgeUri(t.id, SITE_URL))));
for (const uri of uris) {
  const res = await fetch(uri, { method: "HEAD" }).catch(() => null);
  if (!res?.ok) {
    console.error(`\n  ✗ badge metadata not published: ${uri}`);
    console.error("    Run publish-badges.ts and deploy before minting.");
    process.exit(1);
  }
}
console.log(`  ${uris.size} badge file${uris.size === 1 ? "" : "s"} live`);

if (DRY_RUN) { console.log("\nDry run — nothing minted."); process.exit(0); }

// ------------------------------------------------------------------ mint
const umi = createUmi(RPC).use(mplCore());
umi.use(keypairIdentity(umi.eddsa.createKeypairFromSecretKey(
  Uint8Array.from(JSON.parse(fs.readFileSync(KEYPAIR, "utf8"))),
)));
console.log(`\nMinting as ${umi.identity.publicKey}`);

let minted = 0;
for (const w of work) {
  for (const tier of w.owed) {
    await create(umi, {
      asset: generateSigner(umi),
      name: `Sapling ${tier.name}`,
      uri: badgeUri(tier.id, SITE_URL),
      owner: publicKey(w.wallet),
      plugins: [{
        type: "PermanentFreezeDelegate",
        frozen: true,
        /* None, not our own address: an authority we hold is an unlock we
           could be pressured to use. Nobody can thaw this, ever. */
        authority: { type: "None" },
      }],
    }).sendAndConfirm(umi);
    minted++;
    console.log(`  ${w.wallet.slice(0, 4)}…${w.wallet.slice(-4)}  ${tier.name}`);
  }
}

console.log(`\n✓ ${minted} badge${minted === 1 ? "" : "s"} minted, none transferable.`);
