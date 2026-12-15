/**
 * Reading the orders off the chain, the one way every script does it.
 *
 * fulfill-orders and mint-badges used to do this each in their own loop, and
 * the loops had drifted: mint-badges never checked that money came in and
 * never subtracted refunds, so a withdrawal carrying an order memo, or an
 * order refunded in its 14 days, still earned a badge. Both read through here now.
 *
 * For each treasury transaction with an order memo:
 *   - received = what the treasury's USDC account gained in it (after minus
 *     before), so money moving out, or a transfer to someone else, is 0;
 *   - the buyer is the fee payer;
 *   - judgeOrder (src/order.ts) decides whether it counts and for how many trees;
 *   - a refund that sent its exact amount back cancels it (src/refund.ts).
 *
 * The treasury history is read to its end, page by page. One call returns at
 * most 1,000 signatures, and stopping there would drop the oldest orders
 * without a word: their buyers would simply never be minted anything.
 */
import fs from "node:fs";
import type { Connection, ConfirmedSignatureInfo, PublicKey } from "@solana/web3.js";
import { judgeOrder, priceList, receivedBy, type PriceEntry } from "./order.ts";

export { receivedBy };
import { orderPaymentIn, refundedOrders, type PaidOrder } from "./refund.ts";
import { readRefunds } from "./refund-read.ts";

export interface CountedOrder {
  signature: string;
  buyer: string;
  trees: number;
  unitCents: number;
  /** Block time, unix seconds. */
  at: number;
  overpaid: bigint;
  /** Where the money came from and how much: what a refund must send back to cancel it (src/refund.ts). */
  payment: PaidOrder | null;
}

export interface RefusedOrder {
  signature: string;
  buyer: string | null;
  reason: string;
}

export interface OrderBook {
  /** Every signature in the treasury's history, newest first. */
  signatures: ConfirmedSignatureInfo[];
  /** Orders that count, oldest first, refunds already taken out. */
  orders: CountedOrder[];
  refused: RefusedOrder[];
  refunded: number;
}

const ORDER_HINT = /sapling:plant:v1/;
const PAGE = 1000;

/** The site's pricing.json, the file /plant and the app charge from. PRICING overrides the path. */
export const PRICING_FILE = process.env.PRICING ?? "../Sapling Network/sapling-v6/pricing.json";

export function readPriceFile(path = PRICING_FILE): PriceEntry[] {
  return priceList(JSON.parse(fs.readFileSync(path, "utf8")));
}

/** The whole history of an account, newest first. */
export async function allSignatures(conn: Connection, account: PublicKey, pageSize = PAGE): Promise<ConfirmedSignatureInfo[]> {
  const out: ConfirmedSignatureInfo[] = [];
  let before: string | undefined;
  for (;;) {
    const page = await conn.getSignaturesForAddress(account, { limit: pageSize, ...(before ? { before } : {}) });
    out.push(...page);
    if (page.length < pageSize) return out;
    before = page[page.length - 1].signature;
  }
}

/** Prints the refused orders, so each can be looked at and its money sent back. Silence would look like "no problem". */
export function reportRefused(refused: readonly RefusedOrder[], log: (line: string) => void = console.log): void {
  if (!refused.length) return;
  log(`  ${refused.length} payment${refused.length === 1 ? "" : "s"} with an order memo NOT counted (refund by hand if real):`);
  for (const r of refused) {
    const who = r.buyer ? `${r.buyer.slice(0, 4)}…${r.buyer.slice(-4)}` : "unknown";
    log(`    ${r.signature.slice(0, 12)}…  ${who}  ${r.reason}`);
  }
}

export async function readOrders(conn: Connection, treasury: PublicKey, mint: string, prices: readonly PriceEntry[]): Promise<OrderBook> {
  const account = treasury.toBase58();
  const signatures = await allSignatures(conn, treasury);
  const candidates: CountedOrder[] = [];
  const refused: RefusedOrder[] = [];
  const payments: PaidOrder[] = [];

  /* One at a time rather than getParsedTransactions in batches: batching is a
     JSON-RPC batch request, and the free tiers refuse it (Helius 403, the
     public endpoint 429). */
  for (const s of [...signatures].reverse()) {
    if (s.err || !s.memo || !ORDER_HINT.test(s.memo)) continue;
    const tx = await conn.getParsedTransaction(s.signature, { maxSupportedTransactionVersion: 0 });
    // Listed but not returned: skipping it would quietly leave a paying buyer out.
    if (!tx) throw new Error(`transaction ${s.signature} is in the treasury history but could not be read; try again`);
    if (tx.meta?.err) continue;
    const buyer = tx.transaction.message.accountKeys.find((k) => k.signer)?.pubkey.toString() ?? null;
    const received = receivedBy(tx as never, account);
    if (!buyer) { refused.push({ signature: s.signature, buyer, reason: "no signer" }); continue; }
    if (received <= 0n) { refused.push({ signature: s.signature, buyer, reason: "no USDC came into the treasury" }); continue; }
    const v = judgeOrder(s.memo, received, s.blockTime, prices);
    if (!v.ok) { refused.push({ signature: s.signature, buyer, reason: v.reason }); continue; }
    const payment = orderPaymentIn(tx as never, account, mint);
    if (payment) payments.push(payment);
    candidates.push({ signature: s.signature, buyer, trees: v.trees, unitCents: v.unitCents, at: s.blockTime ?? 0, overpaid: v.overpaid, payment });
  }

  const refunds = await readRefunds(conn, signatures, account, mint);
  const cancelled = refundedOrders(payments, refunds);
  return {
    signatures,
    orders: candidates.filter((o) => !cancelled.has(o.signature)),
    refused,
    refunded: cancelled.size,
  };
}
