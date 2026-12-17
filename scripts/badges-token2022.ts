/**
 * Plan the Token-2022 badges (docs/badges.md) on devnet, and simulate them.
 * Plans only: it sends nothing, signs nothing and reads no key file.
 *
 *   DRY_RUN=1 node --experimental-strip-types scripts/badges-token2022.ts
 *
 *   RPC_URL   devnet node for the reads (orders, tree histories, badge accounts)
 *   SIM_RPC_URL  where rent, blockhash and simulation are asked (default: the public
 *             devnet node; the site's relay proxies reads only and refuses these)
 *   ISSUER    the issuer's public key (default: the devnet issuer in certificate-trees.json)
 *   PROBE     a wallet to simulate the planter badge for, eligible or not, to
 *             check the instructions against a real validator
 *   EVENTS    the events file (default ../Sapling Network/sapling-v6/events.json)
 *
 * What a wallet has earned comes from three reads: orders paid to the treasury,
 * certificates our trees minted to it (src/mint-history.ts), and accepted
 * capture packages under captures/. A read that cannot be made is reported as
 * NOT CHECKED, the badges it decides are left out of the plan, and the run
 * exits 1 — "nothing owed" and "could not look" never print the same.
 *
 * Simulation uses sigVerify: false, so no signature is needed; it still runs
 * every instruction, so a wrong byte shows up as a failed simulation.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { join } from "node:path";
import { Connection, PublicKey, Transaction } from "@solana/web3.js";

import { PUBLIC_DEVNET, rpcUrl } from "../src/endpoints.ts";
import { detectNetwork, treasuryUsdcAccount } from "../src/treasury.ts";
import { readOrders, readPriceFile, reportRefused } from "../src/order-read.ts";
import { jsonRpc, mintedByTrees } from "../src/mint-history.ts";
import { certificateTrees } from "../src/certificate-trees.ts";
import { verifyPackage, type CapturePackage, type Hasher } from "../src/capture.ts";
import { verifyEd25519 } from "../src/ed25519.ts";
import { parseEvents } from "../src/events.ts";
import { SITE } from "../src/metadata.ts";
import {
  BADGES, badge2022OnChain, badgeAccountSize, badgeMintAddress, badgeMintInstructions, badgesEarned,
  classifyBadgeAccount, evidencedTrees, participants, type BadgeDef,
} from "../src/badge-token2022.ts";

if (process.env.DRY_RUN !== "1") {
  console.error("Sending is not built yet: this script only plans and simulates. Run it with DRY_RUN=1.");
  process.exit(1);
}

const RPC = rpcUrl();
const NET = await detectNetwork(RPC);
if (NET.name === "mainnet") {
  console.error("This is a mainnet node. Badges are devnet-only until the founder decides the issuer key (docs/badges.md).");
  process.exit(1);
}
const rpc = jsonRpc(RPC);
const simRpc = jsonRpc(process.env.SIM_RPC_URL ?? PUBLIC_DEVNET);
const ISSUER = process.env.ISSUER ?? certificateTrees("devnet")[0].authority;
const SITE_URL = process.env.SITE ?? SITE;
const notChecked: string[] = [];

console.log(`\nNetwork   devnet  ${RPC.split("?")[0]}`);
console.log(`Issuer    ${ISSUER}`);
console.log("Mode      DRY RUN — plans and simulates, sends nothing");

// ------------------------------------------------------- funded and minted
let funded: Map<string, number> | null = null;
let minted: Map<string, number> | null = null;
try {
  const conn = new Connection(RPC, "confirmed");
  const book = await readOrders(conn, new PublicKey(treasuryUsdcAccount(NET)), NET.usdcMint, readPriceFile());
  reportRefused(book.refused);
  funded = new Map();
  for (const o of book.orders) funded.set(o.buyer, (funded.get(o.buyer) ?? 0) + o.trees);
  console.log(`\nOrders    ${book.orders.length} counted, ${funded.size} wallet(s)`);
} catch (e) {
  notChecked.push(`orders: ${(e as Error).message}`);
}
try {
  const h = await mintedByTrees(rpc, certificateTrees(NET.name).map((t) => t.tree));
  minted = h.byOwner;
  console.log(`Minted    ${h.perTree.map((t) => `${t.tree.slice(0, 4)}…=${t.minted}`).join(", ")}, checked against each tree's counter`);
} catch (e) {
  notChecked.push(`certificates minted: ${(e as Error).message}`);
}

// ---------------------------------------------------------- participation
let planters: Set<string> | null = null;
const captures = join(import.meta.dirname, "..", "captures");
const eventsPath = process.env.EVENTS ?? join(import.meta.dirname, "..", "..", "Sapling Network", "sapling-v6", "events.json");
if (!existsSync(captures)) notChecked.push("participation: there is no captures/ folder here");
else if (!existsSync(eventsPath)) notChecked.push(`participation: no events file at ${eventsPath}`);
else {
  const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
  const accepted: CapturePackage[] = [];
  for (const id of readdirSync(captures)) {
    const file = join(captures, id, "capture.json");
    if (!existsSync(file)) continue;
    const pkg = JSON.parse(readFileSync(file, "utf8")) as CapturePackage;
    const photo = async (name: string) => (existsSync(join(captures, id, name)) ? new Uint8Array(readFileSync(join(captures, id, name))) : null);
    const report = await verifyPackage(pkg, hash, photo, verifyEd25519);
    if (report.problems.length) console.log(`  left out ${id}: ${report.problems[0]}`);
    else accepted.push(pkg);
  }
  planters = await participants(accepted, parseEvents(JSON.parse(readFileSync(eventsPath, "utf8"))), hash);
  console.log(`Planters  ${planters.size} wallet(s) from ${accepted.length} verified package(s)`);
}

// ------------------------------------------------------------------ plan
const fundedChecked = funded !== null && minted !== null;
const kinds = new Set<BadgeDef["kind"]>([...(fundedChecked ? ["funded" as const] : []), ...(planters ? ["planted" as const] : [])]);
const wallets = new Set<string>([...(funded?.keys() ?? []), ...(planters ?? [])]);
const PROBE = process.env.PROBE;
if (PROBE) wallets.add(PROBE);

async function account(address: string) {
  const r = await rpc("getAccountInfo", [address, { encoding: "base64", commitment: "confirmed" }]);
  if (!r || !("value" in r)) throw new Error(`getAccountInfo ${address} came back without a value`);
  if (r.value === null) return null;
  return { owner: r.value.owner as string, lamports: r.value.lamports as number, data: Uint8Array.from(Buffer.from(r.value.data[0], "base64")) };
}

async function simulate(wallet: string, badge: BadgeDef, existingLamports: number): Promise<string> {
  const metadata = badge2022OnChain(badge.id, SITE_URL);
  let sim, rent, wire;
  try {
    rent = await simRpc("getMinimumBalanceForRentExemption", [badgeAccountSize(metadata)]);
    const ixs = badgeMintInstructions({ issuer: ISSUER, wallet, badgeId: badge.id, metadata, rentExemptLamports: rent, existingLamports });
    const { value: { blockhash } } = await simRpc("getLatestBlockhash", [{ commitment: "confirmed" }]);
    const tx = new Transaction({ feePayer: new PublicKey(ISSUER), recentBlockhash: blockhash }).add(...ixs);
    wire = tx.serialize({ requireAllSignatures: false, verifySignatures: false });
    sim = await simRpc("simulateTransaction", [wire.toString("base64"), { encoding: "base64", sigVerify: false, replaceRecentBlockhash: true, commitment: "confirmed" }]);
  } catch (e) {
    notChecked.push(`simulation of ${badge.id} for ${wallet}: ${(e as Error).message}`);
    return `simulation NOT RUN (${(e as Error).message})`;
  }
  const v = sim?.value;
  if (!v) { notChecked.push(`simulation of ${badge.id}: no answer`); return "simulation NOT RUN (no answer)"; }
  if (v.err) return `simulation FAILED ${JSON.stringify(v.err)}\n        ${(v.logs ?? []).slice(-4).join("\n        ")}`;
  return `simulation ok, ${wire.length} bytes, ${v.unitsConsumed ?? "?"} CU, rent ${rent} lamports`;
}

console.log("\nPlan");
let owedTotal = 0;
for (const wallet of wallets) {
  const short = `${wallet.slice(0, 4)}…${wallet.slice(-4)}`;
  const earned = badgesEarned({
    trees: fundedChecked ? evidencedTrees(funded!.get(wallet) ?? 0, minted!.get(wallet) ?? 0) : 0,
    planted: planters ? planters.has(wallet) : false,
  }).filter((b) => kinds.has(b.kind));
  const probe = wallet === PROBE && !earned.some((b) => b.id === "planter") ? [BADGES.find((b) => b.id === "planter")!] : [];
  for (const b of [...earned, ...probe]) {
    const address = badgeMintAddress(ISSUER, b.id, wallet).toBase58();
    const state = classifyBadgeAccount(address, await account(address));
    const label = `  ${short}  ${b.name.padEnd(16)} ${address}`;
    if (state.state === "issued") { console.log(`${label}  issued (supply ${state.supply})`); continue; }
    if (!probe.includes(b)) owedTotal++;
    console.log(`${label}  ${probe.includes(b) ? "PROBE, not earned" : "owed"}\n        ${await simulate(wallet, b, state.lamports)}`);
  }
}
console.log(`\n${owedTotal} badge(s) owed. Nothing was sent.`);

if (notChecked.length) {
  console.log(`\nNOT CHECKED — the plan above leaves out what these decide:`);
  for (const n of notChecked) console.log(`  - ${n}`);
  process.exit(1);
}
