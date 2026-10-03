/**
 * Refunds: the 14-day cancellation, written on chain like the order itself.
 *
 * THE RULE (terms of service, "Tree funding")
 * -------------------------------------------
 * A buyer may cancel within 14 days of paying and gets the full amount back,
 * by the means they paid. Orders are not allocated to a planting until their
 * cancellation period has ended, so a cancelled order never touches a tree
 * already bought.
 *
 * HOW A REFUND IS RECORDED
 * ------------------------
 * The refund is one transaction out of the treasury (a Squads vault, so it is
 * proposed and approved by the signers) that does two things together:
 *
 *   1. moves exactly the order's amount of the order's token from the
 *      treasury account to the payer's account for that token;
 *   2. carries the memo  "sapling:refund:v1 order=<order signature>".
 *
 * Anyone reading the treasury's history can then tell which orders were
 * refunded, without a database: an order counts as refunded only when a
 * transaction that names it ALSO moved its exact amount back to its payer.
 * A memo alone is not enough — otherwise anyone could write one, and a refund
 * of the wrong amount, or to the wrong wallet, does not cancel the order.
 *
 * Every reader that counts orders (fulfill-orders, the order book on /plant,
 * the app) subtracts refunded orders, or a refunded buyer would later still be
 * minted certificates for trees nobody paid for.
 */

export const REFUND_TAG = "sapling:refund:v1";
export const REFUND_WINDOW_DAYS = 14;
const DAY_S = 86_400;

export function refundMemo(orderSignature: string): string {
  return `${REFUND_TAG} order=${orderSignature}`;
}

/** The order a refund memo names, or null. Tolerates the "[len] " prefix RPCs add. */
export function parseRefundMemo(memo: string | null | undefined): string | null {
  if (!memo) return null;
  const parts = memo.trim().split(/\s+/).filter((p) => !/^\[\d+\]$/.test(p));
  const at = parts.indexOf(REFUND_TAG);
  if (at < 0) return null;
  for (const p of parts.slice(at + 1)) if (p.startsWith("order=") && p.length > 6) return p.slice(6);
  return null;
}

/**
 * Whether a cancellation request falls inside the window. The request date
 * is what counts, not the date the refund is executed: the law gives the
 * buyer 14 days to ask and the seller 14 days to pay back.
 */
export function withinWindow(paidAt: number, requestedAt: number): boolean {
  return requestedAt >= paidAt && requestedAt - paidAt <= REFUND_WINDOW_DAYS * DAY_S;
}

/** The last moment a request for this order can be made, as a unix time. */
export function windowEnds(paidAt: number): number {
  return paidAt + REFUND_WINDOW_DAYS * DAY_S;
}

export interface PaidOrder {
  signature: string;
  /** Wallet that paid. */
  payer: string;
  /** Token account the payment came from (the payer's account for this mint). */
  from: string;
  mint: string;
  /** Base units of the token. */
  amount: bigint;
}

export interface RefundTransfer {
  /** The transaction that carried the refund. */
  signature: string;
  /** The order its memo names. */
  order: string;
  /** Token account the money went to. */
  to: string;
  mint: string;
  amount: bigint;
}

/** A refund cancels an order only if it sent the order's exact amount back to where it came from. */
export function cancels(order: PaidOrder, refund: RefundTransfer): boolean {
  return refund.order === order.signature && refund.to === order.from && refund.mint === order.mint && refund.amount === order.amount;
}

/** Signatures of the orders that have been refunded. */
export function refundedOrders(orders: readonly PaidOrder[], refunds: readonly RefundTransfer[]): Set<string> {
  const out = new Set<string>();
  for (const o of orders) if (refunds.some((r) => cancels(o, r))) out.add(o.signature);
  return out;
}

/* ------------------------------------------------- reading a parsed transaction
   Shapes follow @solana/web3.js getParsedTransaction, kept structural so the
   app (a different SDK) can pass the same JSON. */

interface ParsedIx {
  program?: string;
  programId?: { toString(): string } | string;
  parsed?: unknown;
}
export interface ParsedTxLike {
  transaction: { signatures: string[]; message: { instructions: ParsedIx[] } };
  meta: { err: unknown; innerInstructions?: { instructions: ParsedIx[] }[] | null } | null;
}

const MEMO_PROGRAMS = new Set(["MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", "Memo1UhkJRfHyvLMcVucJwxXeuD728EqVDDwQDxFMNo"]);
const TOKEN_PROGRAM = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const pid = (ix: ParsedIx) => (typeof ix.programId === "string" ? ix.programId : ix.programId?.toString() ?? "");

function allInstructions(tx: ParsedTxLike): ParsedIx[] {
  // A Squads execution runs the refund as inner instructions of its own call.
  return [...tx.transaction.message.instructions, ...(tx.meta?.innerInstructions ?? []).flatMap((g) => g.instructions)];
}

/**
 * The order payment this transaction made into `treasuryAccount`: who paid,
 * from which token account, how much. Null if it is not one. The memo is not
 * read here — callers already filter on it — because what matters for a
 * refund is where the money came from and how much it was.
 */
export function orderPaymentIn(tx: ParsedTxLike & { transaction: { message: { accountKeys?: { pubkey: { toString(): string } | string; signer?: boolean }[] } } }, treasuryAccount: string, mint: string): PaidOrder | null {
  if (!tx.meta || tx.meta.err) return null;
  const keys = tx.transaction.message.accountKeys ?? [];
  const payer = keys.find((k) => k.signer);
  for (const ix of allInstructions(tx)) {
    if (pid(ix) !== TOKEN_PROGRAM && ix.program !== "spl-token") continue;
    const p = ix.parsed as { type?: string; info?: Record<string, unknown> } | undefined;
    if (!p?.info || (p.type !== "transferChecked" && p.type !== "transfer")) continue;
    if (p.info.destination !== treasuryAccount) continue;
    if (p.type === "transferChecked" && p.info.mint !== mint) continue;
    const raw = p.type === "transferChecked" ? (p.info.tokenAmount as { amount?: string } | undefined)?.amount : (p.info.amount as string | undefined);
    if (!raw || !payer) continue;
    return { signature: tx.transaction.signatures[0], payer: String(payer.pubkey), from: String(p.info.source), mint, amount: BigInt(raw) };
  }
  return null;
}

/**
 * The refund this transaction made out of `treasuryAccount`, or null if it is
 * not a refund (no refund memo, failed, or no matching transfer out).
 */
export function refundIn(tx: ParsedTxLike, treasuryAccount: string, mint: string): RefundTransfer | null {
  if (!tx.meta || tx.meta.err) return null;
  const ixs = allInstructions(tx);
  const memo = ixs.find((ix) => ix.program === "spl-memo" || MEMO_PROGRAMS.has(pid(ix)));
  const order = parseRefundMemo(typeof memo?.parsed === "string" ? memo.parsed : null);
  if (!order) return null;
  for (const ix of ixs) {
    if (pid(ix) !== TOKEN_PROGRAM && ix.program !== "spl-token") continue;
    const p = ix.parsed as { type?: string; info?: Record<string, unknown> } | undefined;
    if (!p?.info || (p.type !== "transferChecked" && p.type !== "transfer")) continue;
    if (p.info.source !== treasuryAccount) continue;
    if (p.type === "transferChecked" && p.info.mint !== mint) continue;
    const raw = p.type === "transferChecked" ? (p.info.tokenAmount as { amount?: string } | undefined)?.amount : (p.info.amount as string | undefined);
    if (!raw) continue;
    return { signature: tx.transaction.signatures[0], order, to: String(p.info.destination), mint, amount: BigInt(raw) };
  }
  return null;
}
