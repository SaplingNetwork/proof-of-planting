/**
 * The published order book (sapling.network/orders.json): every order that
 * counts, judged by the rule the desk mints by (src/order.ts), so the public
 * tally on /plant and in the app cannot be inflated by a memo.
 *
 * WHY A FILE, AND WHY IT IS NOT TRUSTED BLINDLY
 * --------------------------------------------
 * The tally used to add up memos straight from the treasury's history: one
 * call, no transaction opened, and anyone could send a millionth of a dollar
 * with "trees=1000000" and have the public counter say a million trees were
 * funded. Judging every order in a visitor's browser means opening every
 * transaction on every page view. So scripts/publish-orders.ts judges the
 * whole history and publishes the result with `through`, the newest
 * signature it read. The page shows the file, then judges only what arrived
 * after `through`, in the browser, with the same rule. Anyone can rebuild the
 * file from the chain and compare: it is a cache of a public computation,
 * not a claim.
 *
 * No Node imports: the site bundles this file (src/site-bundle.ts).
 */
import { judgeOrder, receivedBy, type BalancesTx, type PriceEntry } from "./order.ts";
import { cancels, orderPaymentIn, refundIn, type ParsedTxLike, type RefundTransfer } from "./refund.ts";

export const ORDERS_SCHEMA = "sapling/orders/v1";

export interface PublishedOrder {
  signature: string;
  buyer: string;
  /** Token account the payment came from, and the amount in base units: what a refund must return. Null if the transfer could not be read. */
  from: string | null;
  amount: string | null;
  trees: number;
  unitCents: number;
  /** Block time, unix seconds. */
  at: number;
}

export interface OrdersFile {
  schema: typeof ORDERS_SCHEMA;
  network: "mainnet" | "devnet";
  /** The treasury's USDC account, and the mint. */
  treasury: string;
  mint: string;
  generatedAt: string;
  /** Newest treasury signature read; null when the history was empty. */
  through: string | null;
  /** Oldest first, refunded orders already removed. */
  orders: PublishedOrder[];
  refunded: number;
  refused: number;
}

const SIG = /^[1-9A-HJ-NP-Za-km-z]{64,90}$/;
const ADDR = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Reads a published file. Throws on anything off: a wrong tally is worse than none. */
export function parseOrdersFile(json: unknown): OrdersFile {
  const f = json as Partial<OrdersFile> | null;
  if (!f || f.schema !== ORDERS_SCHEMA) throw new Error(`orders.json: schema must be ${ORDERS_SCHEMA}`);
  if (f.network !== "mainnet" && f.network !== "devnet") throw new Error("orders.json: network must be mainnet or devnet");
  if (!ADDR.test(String(f.treasury)) || !ADDR.test(String(f.mint))) throw new Error("orders.json: treasury and mint must be addresses");
  if (typeof f.generatedAt !== "string" || !Number.isFinite(Date.parse(f.generatedAt))) throw new Error("orders.json: generatedAt is not a time");
  if (f.through !== null && !SIG.test(String(f.through))) throw new Error("orders.json: through must be a signature or null");
  if (!Array.isArray(f.orders)) throw new Error("orders.json: orders is not a list");
  const seen = new Set<string>();
  f.orders.forEach((o, i) => {
    const at = `orders.json: orders[${i}]`;
    if (!SIG.test(String(o?.signature)) || seen.has(o.signature)) throw new Error(`${at}.signature is missing or repeated`);
    seen.add(o.signature);
    if (!ADDR.test(String(o.buyer))) throw new Error(`${at}.buyer is not an address`);
    if (!(Number.isInteger(o.trees) && o.trees > 0 && Number.isInteger(o.unitCents) && o.unitCents > 0)) throw new Error(`${at}: trees and unitCents must be positive whole numbers`);
    if (!(Number.isInteger(o.at) && o.at > 0)) throw new Error(`${at}.at is not a time`);
    if ((o.from === null) !== (o.amount === null) || (o.amount !== null && !/^\d+$/.test(String(o.amount)))) throw new Error(`${at}: from and amount go together`);
  });
  for (const k of ["refunded", "refused"] as const) if (!(Number.isInteger(f[k]) && f[k]! >= 0)) throw new Error(`orders.json: ${k} must be a count`);
  return f as OrdersFile;
}

export interface Totals { orders: number; trees: number; cents: number }

export function totals(orders: readonly PublishedOrder[]): Totals {
  return orders.reduce((t, o) => ({ orders: t.orders + 1, trees: t.trees + o.trees, cents: t.cents + o.trees * o.unitCents }), { orders: 0, trees: 0, cents: 0 });
}

/** What one treasury transaction is: an order that counts, a refund, or neither (with the reason when it carried an order memo). */
export type Judged =
  | { kind: "order"; order: PublishedOrder }
  | { kind: "refund"; refund: RefundTransfer }
  | { kind: "refused"; reason: string }
  | { kind: "none" };

type TxLike = BalancesTx & ParsedTxLike & { transaction: { message: { accountKeys: { pubkey: { toString(): string } | string; signer?: boolean }[] } } };

/**
 * Judges one treasury transaction by the desk's rule. `memo` is the
 * signature list's memo field (null for a Squads refund, whose memo is inner).
 */
export function judgeTransaction(signature: string, memo: string | null, blockTime: number | null | undefined, tx: TxLike, treasury: string, mint: string, prices: readonly PriceEntry[]): Judged {
  if (!tx.meta || (tx.meta as { err?: unknown }).err) return { kind: "none" };
  if (memo && /sapling:plant:v1/.test(memo)) {
    const keys = tx.transaction.message.accountKeys as { pubkey: { toString(): string } | string; signer?: boolean }[];
    const signer = keys.find((k) => k.signer);
    const buyer = signer ? String(signer.pubkey) : null;
    if (!buyer) return { kind: "refused", reason: "no signer" };
    const received = receivedBy(tx, treasury);
    if (received <= 0n) return { kind: "refused", reason: "no USDC came into the treasury" };
    const v = judgeOrder(memo, received, blockTime, prices);
    if (!v.ok) return { kind: "refused", reason: v.reason };
    const pay = orderPaymentIn(tx as never, treasury, mint);
    return { kind: "order", order: { signature, buyer, from: pay?.from ?? null, amount: pay ? pay.amount.toString() : null, trees: v.trees, unitCents: v.unitCents, at: blockTime ?? 0 } };
  }
  const r = refundIn(tx, treasury, mint);
  return r ? { kind: "refund", refund: r } : { kind: "none" };
}

/** The published orders plus the newer ones, minus every order a refund (old or new) cancels. Oldest first. */
export function withNewer(file: OrdersFile, newer: readonly PublishedOrder[], refunds: readonly RefundTransfer[]): PublishedOrder[] {
  const all = [...file.orders, ...newer.filter((n) => !file.orders.some((o) => o.signature === n.signature))].sort((a, b) => a.at - b.at);
  return all.filter((o) => !(o.from && o.amount && refunds.some((r) => cancels({ signature: o.signature, payer: o.buyer, from: o.from!, mint: file.mint, amount: BigInt(o.amount!) }, r))));
}
