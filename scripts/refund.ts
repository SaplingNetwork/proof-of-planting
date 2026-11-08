/**
 * Refund an order inside its 14-day cancellation period.
 *
 *   node --experimental-strip-types scripts/refund.ts <order signature>
 *       checks the order and prints a transaction to import into Squads
 *   ... refund.ts <order signature> --requested=2026-10-03
 *       the day the buyer asked, if not today (the window is counted on it)
 *   ... refund.ts <order signature> --verify
 *       after the signers executed it: confirms the order now counts as refunded
 *
 * Nothing is signed or sent here. The treasury is a Squads vault, so a refund
 * is a proposal the signers approve; this script only checks the order and
 * writes the transaction for them (see src/refund.ts for the rule):
 *
 *   1. the order is a real payment into the treasury, read from the chain;
 *   2. the request falls within 14 days of the payment;
 *   3. it has not been refunded already;
 *   4. the refund sends the exact amount back to the token account it came
 *      from, with the memo  sapling:refund:v1 order=<signature>.
 *
 * In Squads: TX Builder → new draft → Add instruction → "Import base58
 * encoded tx" → paste → Simulate → Initiate. A second signer approves, one of
 * them executes. Then run with --verify.
 */
import { Connection, PublicKey, Transaction, TransactionInstruction } from "@solana/web3.js";
import bs58 from "bs58";
import { rpcUrl } from "../src/endpoints.ts";
import { detectNetwork, treasuryUsdcAccount, assertTreasuryAccount } from "../src/treasury.ts";
import { cancels, orderPaymentIn, refundMemo, windowEnds, withinWindow, type ParsedTxLike } from "../src/refund.ts";
import { readRefunds } from "../src/refund-read.ts";
import { allSignatures } from "../src/order-read.ts";

process.on("uncaughtException", (e: any) => {
  console.error(`\n✗ ${e?.message ?? e}`);
  process.exitCode = 1;
});

const args = process.argv.slice(2);
const orderSig = args.find((a) => !a.startsWith("--"));
const VERIFY = args.includes("--verify");
const requestedArg = args.find((a) => a.startsWith("--requested="))?.slice(12);
if (!orderSig) throw new Error("Usage: refund.ts <order signature> [--requested=YYYY-MM-DD] [--verify]");

const RPC = rpcUrl();
const NET = await detectNetwork(RPC);
const TREASURY_ATA = treasuryUsdcAccount(NET);
const USDC_DECIMALS = 6;
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const MEMO_PROGRAM = new PublicKey("MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr");
const conn = new Connection(RPC, "confirmed");
const usdc = (n: bigint) => `${(Number(n) / 10 ** USDC_DECIMALS).toFixed(2)} USDC`;
const day = (t: number) => new Date(t * 1000).toISOString().slice(0, 10);

console.log(`\nNetwork   ${NET.name}`);
console.log(`Treasury  ${TREASURY_ATA}  (vault ${NET.treasuryOwner})`);

// The treasury account is checked against the chain before anything is read from it.
const info: any = (await conn.getParsedAccountInfo(new PublicKey(TREASURY_ATA))).value?.data;
assertTreasuryAccount(TREASURY_ATA, info?.parsed?.info ? { mint: info.parsed.info.mint, owner: info.parsed.info.owner } : null, NET);

// ---------------------------------------------------------------- the order
const tx = await conn.getParsedTransaction(orderSig, { maxSupportedTransactionVersion: 0 });
if (!tx) throw new Error(`transaction ${orderSig} not found on ${NET.name}`);
const memo = [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions)]
  .map((ix: any) => (typeof ix.parsed === "string" ? ix.parsed : ""))
  .find((m) => /sapling:plant:v1\s+trees=\d+/.test(m));
if (!memo) throw new Error("this transaction carries no order memo: it is not an order");
const order = orderPaymentIn(tx as unknown as Parameters<typeof orderPaymentIn>[0], TREASURY_ATA, NET.usdcMint);
if (!order) throw new Error("no payment into the treasury in this transaction: nothing to refund");
const paidAt = tx.blockTime ?? 0;

console.log(`\nOrder     ${orderSig}`);
console.log(`  memo    ${memo}`);
console.log(`  paid    ${usdc(order.amount)} on ${day(paidAt)} by ${order.payer}`);
console.log(`  from    ${order.from}`);

// ---------------------------------------------------------------- refunded already?
/* The whole history, not the latest 1,000: a refund older than that would not
   be found, and the same order could be refunded a second time. */
const sigs = await allSignatures(conn, new PublicKey(TREASURY_ATA));
const refunds = await readRefunds(conn, sigs, TREASURY_ATA, NET.usdcMint);
const done = refunds.find((r) => cancels(order, r));
const named = refunds.filter((r) => r.order === orderSig && !cancels(order, r));

if (VERIFY) {
  if (done) console.log(`\n✓ refunded by ${done.signature}: ${usdc(done.amount)} back to ${done.to}. The order no longer counts.`);
  else {
    console.log(`\n✗ no refund of this order found yet.`);
    process.exitCode = 1;
  }
  for (const r of named) console.log(`  ! ${r.signature} names this order but sent ${usdc(r.amount)} to ${r.to} — it does not cancel it`);
} else {
  if (done) throw new Error(`already refunded by ${done.signature}`);
  for (const r of named) console.log(`  ! ${r.signature} names this order but does not match it (${usdc(r.amount)} to ${r.to})`);

  // ---------------------------------------------------------------- the window
  const requested = requestedArg ? Math.floor(Date.parse(`${requestedArg}T23:59:59Z`) / 1000) : Math.floor(Date.now() / 1000);
  if (!Number.isFinite(requested)) throw new Error(`not a date: ${requestedArg}`);
  if (!withinWindow(paidAt, requested)) {
    throw new Error(`requested ${day(requested)}, but the cancellation period ended ${day(windowEnds(paidAt))}. Outside the 14 days this is not a cancellation; see the terms (planting not possible → refund) instead.`);
  }
  console.log(`  window  open until ${day(windowEnds(paidAt))} — request of ${day(requested)} is inside it`);

  // The account the money came from must still exist to receive it back.
  const back: any = (await conn.getParsedAccountInfo(new PublicKey(order.from))).value?.data;
  if (back?.parsed?.info?.mint !== NET.usdcMint) {
    throw new Error(`the paying token account ${order.from} no longer holds ${NET.name} USDC (closed?). Ask the buyer for their wallet and refund to its USDC account by hand.`);
  }

  // ---------------------------------------------------------------- the transaction
  const vault = new PublicKey(NET.treasuryOwner);
  const data = Buffer.alloc(10);
  data.writeUInt8(12, 0); // TransferChecked
  data.writeBigUInt64LE(order.amount, 1);
  data.writeUInt8(USDC_DECIMALS, 9);
  const transfer = new TransactionInstruction({
    programId: TOKEN_PROGRAM,
    keys: [
      { pubkey: new PublicKey(TREASURY_ATA), isSigner: false, isWritable: true },
      { pubkey: new PublicKey(NET.usdcMint), isSigner: false, isWritable: false },
      { pubkey: new PublicKey(order.from), isSigner: false, isWritable: true },
      { pubkey: vault, isSigner: true, isWritable: false },
    ],
    data,
  });
  const note = new TransactionInstruction({ programId: MEMO_PROGRAM, keys: [], data: Buffer.from(refundMemo(orderSig), "utf8") });
  const refundTx = new Transaction({ feePayer: vault, recentBlockhash: (await conn.getLatestBlockhash()).blockhash }).add(transfer, note);
  const b58 = bs58.encode(refundTx.serialize({ requireAllSignatures: false, verifySignatures: false }));

  console.log(`\nRefund    ${usdc(order.amount)} → ${order.from}`);
  console.log(`  memo    ${refundMemo(orderSig)}`);
  console.log(`\nImport into Squads (TX Builder → Add instruction → Import base58 encoded tx):\n`);
  console.log(b58);
  console.log(`\nThen simulate, initiate, have a second signer approve, execute, and run:`);
  console.log(`  node --experimental-strip-types scripts/refund.ts ${orderSig} --verify`);
}
