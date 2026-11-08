/**
 * The closed beta's count: what each tester earned, from the chain and the
 * team's ticks (rules in src/beta.ts, terms at sapling.network/beta/).
 *
 *   node --experimental-strip-types scripts/beta-tally.ts [testers.json]
 *       prints the table; testers.json defaults to records/beta/testers.json
 *   ... beta-tally.ts --out
 *       also writes records/beta/tally-<date>.json for the payout proposal
 *   ... beta-tally.ts --captures=<dir>
 *       where imported packages are (default captures/)
 *   ... beta-tally.ts --json
 *       the result as JSON on stdout, progress on stderr (the desk's beta tab)
 *
 * Read, never written: nothing is signed or sent here. Devnet only — the beta
 * runs there, and a mainnet RPC is refused.
 *
 *   orders, refunds   every transaction into and out of the devnet treasury
 *   event sessions    capture.json files under captures/ (import-capture.ts
 *                     put them there), checked again here with signatures
 *   identity check    each wallet's reward attestation (src/eligibility.ts)
 *
 * Any read that fails stops the count. A tally made from half the treasury
 * history would under-pay people and look complete.
 *
 * The testers file holds Discord names and is personal data: it lives in
 * records/ (git-ignored) and is never published. What is published after
 * payment is the wallet and amount list (`published` in the --out file).
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Connection, PublicKey } from "@solana/web3.js";
import { address, createSolanaRpc } from "@solana/kit";
import { deriveAttestationPda, deriveCredentialPda, deriveSchemaPda, deserializeAttestationData, fetchMaybeAttestation, fetchSchema } from "sas-lib";

import { BETA_SCHEMA, parseBetaFile, tally, TASK_IDS, TASK_SAPN, type ChainFacts, type TaskId } from "../src/beta.ts";
import { verifyPackage, type CapturePackage, type Hasher } from "../src/capture.ts";
import { verifyEd25519 } from "../src/ed25519.ts";
import { authorize, parseEvents } from "../src/events.ts";
import { CREDENTIAL_NAME, ISSUERS, mayReceive, SCHEMA_NAME, SCHEMA_VERSION } from "../src/eligibility.ts";
import { rpcUrl } from "../src/endpoints.ts";
import { orderPaymentIn, refundIn, cancels, type ParsedTxLike, type PaidOrder, type RefundTransfer } from "../src/refund.ts";
import { assertTreasuryAccount, detectNetwork, treasuryUsdcAccount } from "../src/treasury.ts";

process.on("uncaughtException", (e: any) => {
  console.error(`\n✗ ${e?.message ?? e}`);
  process.exitCode = 1;
});

const args = process.argv.slice(2);
const FILE = args.find((a) => !a.startsWith("--")) ?? "records/beta/testers.json";
const CAPTURES = args.find((a) => a.startsWith("--captures="))?.slice(11) ?? "captures";
const OUT = args.includes("--out");
const JSON_OUT = args.includes("--json");
/* With --json, stdout carries only the result; everything said along the way goes to stderr. */
const say = JSON_OUT ? (...a: unknown[]) => console.error(...a) : (...a: unknown[]) => console.log(...a);

if (!existsSync(FILE)) {
  throw new Error(`${FILE} not found. Start it like this (records/ is git-ignored):
{
  "schema": "${BETA_SCHEMA}",
  "starts": "2026-10-10", "ends": "2026-10-30",
  "events": ["EVT-2026-10-BETA"],
  "testers": [
    { "handle": "discord-name", "wallet": "<address>", "joined": "2026-10-10",
      "done": ["intro", "practice"],
      "bonus": [{ "level": "minor", "date": "2026-10-12", "note": "#beta link" }] }
  ]
}`);
}
const file = parseBetaFile(JSON.parse(readFileSync(FILE, "utf8")));

const RPC = rpcUrl();
const NET = await detectNetwork(RPC);
if (NET.name !== "devnet") throw new Error(`the beta runs on devnet; ${RPC} is ${NET.name}`);
const TREASURY_ATA = treasuryUsdcAccount(NET);
const conn = new Connection(RPC, "confirmed");

say(`\nNetwork   ${NET.name}`);
say(`Beta      ${file.starts} → ${file.ends}, ${file.testers.length} testers, events ${file.events.join(", ") || "(none)"}`);

const info: any = (await conn.getParsedAccountInfo(new PublicKey(TREASURY_ATA))).value?.data;
assertTreasuryAccount(TREASURY_ATA, info?.parsed?.info ? { mint: info.parsed.info.mint, owner: info.parsed.info.owner } : null, NET);

// ---------------------------------------------------------------- the treasury's whole history
const sigs: { signature: string; err: unknown }[] = [];
for (let before: string | undefined; ; ) {
  const page = await conn.getSignaturesForAddress(new PublicKey(TREASURY_ATA), { limit: 1000, before });
  sigs.push(...page);
  if (page.length < 1000) break;
  before = page[page.length - 1].signature;
}

const ORDER_RE = /sapling:plant:v1\s+trees=\d+/;
const orders: (PaidOrder & { paidAt: number })[] = [];
const refunds: RefundTransfer[] = [];
for (const s of sigs) {
  if (s.err) continue;
  const tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
  // Listed by the RPC but not returned: a gap, and the count would be wrong without it.
  if (!tx) throw new Error(`transaction ${s.signature} is in the treasury history but could not be read; run again`);
  const memos = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions)]
    .map((ix: any) => (typeof ix.parsed === "string" ? ix.parsed : ""));
  if (memos.some((m) => ORDER_RE.test(m))) {
    const o = orderPaymentIn(tx as unknown as Parameters<typeof orderPaymentIn>[0], TREASURY_ATA, NET.usdcMint);
    if (o) orders.push({ ...o, paidAt: tx.blockTime ?? 0 });
  } else {
    const r = refundIn(tx as unknown as ParsedTxLike, TREASURY_ATA, NET.usdcMint);
    if (r) refunds.push(r);
  }
}
say(`Treasury  ${sigs.length} transactions read: ${orders.length} orders, ${refunds.length} refunds`);

// ---------------------------------------------------------------- lead-signed sessions
const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const sessions: ChainFacts["sessions"][number][] = [];
const rejected: string[] = [];
/* The site's events file decides which sessions count, as at import: a lead-signed session at a
   lead event, or a session with the right code at the beta's online event (no lead there). */
const EVENTS_FILE = args.find((a) => a.startsWith("--events="))?.slice(9) ?? join("..", "Sapling Network", "sapling-v6", "events.json");
const events = existsSync(EVENTS_FILE) ? parseEvents(JSON.parse(readFileSync(EVENTS_FILE, "utf8"))) : null;
if (existsSync(CAPTURES) && !events) throw new Error(`${EVENTS_FILE} not found: event sessions cannot be checked (--events=<file>)`);
if (existsSync(CAPTURES)) {
  for (const dir of readdirSync(CAPTURES)) {
    const p = join(CAPTURES, dir, "capture.json");
    if (!existsSync(p)) continue;
    const pkg = JSON.parse(readFileSync(p, "utf8")) as CapturePackage;
    if (!pkg.header?.event) continue;
    const report = await verifyPackage(pkg, hash, undefined, verifyEd25519);
    if (!pkg.signature) report.problems.push("not signed by the capturer");
    else report.problems.push(...(await authorize(events!, pkg, hash)));
    if (report.problems.length) {
      rejected.push(`${dir}: ${report.problems.join("; ")}`);
      continue;
    }
    sessions.push({
      capturer: pkg.signature!.wallet,
      lead: pkg.lead?.wallet ?? "",
      event: pkg.header.event.id,
      sealedAt: Math.floor(Date.parse(pkg.seal!.closedAt) / 1000),
    });
  }
}
say(`Sessions  ${sessions.length} lead-signed at an event under ${CAPTURES}/${rejected.length ? `, ${rejected.length} rejected` : ""}`);
for (const r of rejected) say(`  ! ${r}`);

// ---------------------------------------------------------------- the count
const chain: ChainFacts = {
  orders: orders.map((o) => ({ signature: o.signature, payer: o.payer, paidAt: o.paidAt, refunded: refunds.some((r) => cancels(o, r)) })),
  sessions,
};
const now = Math.floor(Date.now() / 1000);
const result = tally(file, chain, now);

// ---------------------------------------------------------------- identity check
const rpc = createSolanaRpc(RPC);
const issuer = address(ISSUERS.devnet[0]);
const [credential] = await deriveCredentialPda({ authority: issuer, name: CREDENTIAL_NAME });
const [schema] = await deriveSchemaPda({ credential, name: SCHEMA_NAME, version: SCHEMA_VERSION });
const schemaAcc = await fetchSchema(rpc, schema);
const kyc = new Map<string, "yes" | "no" | "none">();
for (const t of file.testers) {
  const [pda] = await deriveAttestationPda({ credential, schema, nonce: address(t.wallet) });
  const acc = await fetchMaybeAttestation(rpc, pda);
  if (!acc.exists) kyc.set(t.wallet, "none");
  else {
    const d = deserializeAttestationData<{ work: boolean; holding: boolean; rules: number }>(schemaAcc.data, Uint8Array.from(acc.data.data));
    kyc.set(t.wallet, mayReceive({ ...d, expiry: Number(acc.data.expiry), signer: acc.data.signer }, "work", now, ISSUERS.devnet) ? "yes" : "no");
  }
}

// ---------------------------------------------------------------- the table
const SHORT: Record<TaskId, string> = { stay: "14d", intro: "int", wallet: "wal", buy: "buy", refund: "ref", practice: "prc", event: "evt", survey: "srv", review: "rev" };
const mark = { chain: "◆", team: "✓", "worked out": "●", "": "·" } as const;
const pad = (s: string, n: number) => s.padEnd(n);
const w = Math.max(8, ...result.rows.map((r) => r.handle.length));
say(`\n${pad("tester", w)}  wallet     ${TASK_IDS.map((id) => SHORT[id]).join(" ")}  tasks bonus total  ID check`);
for (const r of result.rows) {
  const k = kyc.get(r.wallet)!;
  say(
    `${pad(r.handle, w)}  ${r.wallet.slice(0, 4)}…${r.wallet.slice(-4)}  ${TASK_IDS.map((id) => pad(mark[r.tasks[id]], 3)).join(" ")}  ${String(r.tasksSapn).padStart(5)} ${String(r.bonusSapn).padStart(5)} ${String(r.total).padStart(5)}  ${k === "yes" ? "ok" : k === "no" ? "not eligible" : "not done"}`,
  );
  for (const n of r.notes) say(`${" ".repeat(w + 2)}  ! ${n}`);
}
say(`\n◆ chain  ✓ ticked by the team  ● worked out (join date, or a wallet that paid or signed)  · not yet`);
say(`Amounts   ${TASK_IDS.map((id) => `${SHORT[id]} ${TASK_SAPN[id]}`).join(" · ")}`);
say(`Bonus     ${result.pool.paid} of 12500 used, ${result.pool.left} left${result.pool.asked > result.pool.paid ? ` (${result.pool.asked - result.pool.paid} asked beyond the pool)` : ""}`);
const payable = result.rows.filter((r) => r.total > 0 && kyc.get(r.wallet) === "yes");
const waiting = result.rows.filter((r) => r.total > 0 && kyc.get(r.wallet) !== "yes");
say(`Trees     ${result.trees} to plant (5 for each tester who completed the 14 days)`);
say(`Total     ${result.total} SAPN earned; ${payable.reduce((n, r) => n + r.total, 0)} payable now, ${waiting.reduce((n, r) => n + r.total, 0)} waiting for an identity check`);

const outPath = OUT ? `records/beta/tally-${new Date().toISOString().slice(0, 10)}.json` : null;
if (JSON_OUT) {
  console.log(JSON.stringify({
    made: new Date().toISOString(),
    network: NET.name,
    beta: { starts: file.starts, ends: file.ends },
    read: { transactions: sigs.length, orders: orders.length, refunds: refunds.length, sessions: sessions.length, rejected },
    pool: result.pool,
    total: result.total,
    trees: result.trees,
    payable: payable.reduce((n, r) => n + r.total, 0),
    waiting: waiting.reduce((n, r) => n + r.total, 0),
    rows: result.rows.map((r) => ({ ...r, idCheck: kyc.get(r.wallet) })),
    wrote: outPath,
  }));
}

if (OUT) {
  mkdirSync("records/beta", { recursive: true });
  const path = outPath!;
  writeFileSync(path, JSON.stringify({
    schema: "sapling/beta-tally/v1",
    made: new Date().toISOString(),
    network: NET.name,
    beta: { starts: file.starts, ends: file.ends },
    pool: result.pool,
    rows: result.rows.map((r) => ({ ...r, idCheck: kyc.get(r.wallet) })),
    // The list to publish after payment: no names, only wallets and amounts.
    published: payable.map((r) => ({ wallet: r.wallet, sapn: r.total })),
    // Trees go to everyone who completed the 14 days; no identity check is needed for a tree.
    trees: result.rows.filter((r) => r.trees > 0).map((r) => ({ wallet: r.wallet, trees: r.trees })),
  }, null, 2) + "\n");
  say(`\nWrote ${path}`);
}
