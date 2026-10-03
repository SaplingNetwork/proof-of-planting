/**
 * Reading refunds off the chain: every transaction out of the treasury that
 * carries a refund memo and moved money back. Kept apart from refund.ts so
 * that file stays free of network code (the app copies the rules, not the RPC).
 *
 * A Squads execution runs the refund as inner instructions, and RPCs only put
 * top-level memos in getSignaturesForAddress' `memo` field — so a refund can
 * show up there with no memo at all. Every treasury transaction without an
 * order memo is therefore opened and read.
 */
import type { Connection, ConfirmedSignatureInfo } from "@solana/web3.js";
import { refundIn, type ParsedTxLike, type RefundTransfer } from "./refund.ts";

const ORDER_RE = /sapling:plant:v1\s+trees=\d+/;

export async function readRefunds(conn: Connection, sigs: readonly ConfirmedSignatureInfo[], treasuryAccount: string, mint: string): Promise<RefundTransfer[]> {
  const out: RefundTransfer[] = [];
  for (const s of sigs) {
    if (s.err) continue;
    if (s.memo && ORDER_RE.test(s.memo)) continue; // an order coming in
    const tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
    // Listed but not returned: skipping it could hide a refund, and the order would look refundable again.
    if (!tx) throw new Error(`transaction ${s.signature} is in the treasury history but could not be read; try again`);
    const r = refundIn(tx as unknown as ParsedTxLike, treasuryAccount, mint);
    if (r) out.push(r);
  }
  return out;
}
