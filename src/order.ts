/**
 * What an order is worth: the rule every reader of the treasury applies before
 * it counts a tree as paid for.
 *
 * WHY THE MEMO IS NOT ENOUGH
 * --------------------------
 * An order is a USDC transfer into the treasury carrying the memo
 * "sapling:plant:v1 trees=N unit=P". The memo is text the buyer writes. Until
 * 8 November 2026 the readers took N from it and checked only that some USDC
 * had come in, so a transfer of one millionth of a dollar with "trees=1000"
 * would have been owed a thousand certificates (found in the 24 October audit).
 *
 * So an order counts only when both hold:
 *
 *   1. P is a price we published for the moment it was paid (pricing.json).
 *      Without this, "trees=1000 unit=0.000001" passes any amount check.
 *   2. The money that came in covers it: received >= N x P.
 *
 * Paying more than N x P counts N trees and reports the rest; it is never read
 * as more trees. An order that fails either check is not counted and is listed
 * as refused, so a person can look at it and send the money back.
 *
 * WHICH PRICE WAS "PUBLISHED FOR THAT MOMENT"
 * -------------------------------------------
 * pricing.json carries the current price with `announcedAt` and
 * `effectiveFrom`, and `history` holds the ones before it. When the price
 * changes, the old entry moves into `history`; it is never deleted, or every
 * order paid at it would turn into a refusal.
 *
 * A price is accepted from the day it is announced: /plant and the app charge
 * whatever the file says as soon as it is deployed. The one before it stays
 * accepted until one day after the new one takes effect, for a page or an app
 * that was opened before the change.
 *
 * No network code here: the app and the site copy these rules.
 */

export const ORDER_TAG = "sapling:plant:v1";

/** USDC has 6 decimals: one cent is 10,000 base units. */
const UNITS_PER_CENT = 10_000n;
const DAY_S = 86_400;
const GRACE_S = DAY_S;
/** More trees than this in one memo is not an order a person placed. */
export const MAX_TREES = 1_000_000;

export interface OrderMemo {
  trees: number;
  /** The unit price written in the memo, in cents. */
  unitCents: number;
}

/**
 * The order a memo states, or null. Strict on purpose: a unit price has at most
 * two decimals (/plant and the app write it with toFixed(2)), so there is no
 * float to round and no "1e-6" to slip past. Tolerates the "[len] " prefix RPCs add.
 */
export function parseOrderMemo(memo: string | null | undefined): OrderMemo | null {
  if (!memo) return null;
  const m = /(?:^|\s)sapling:plant:v1\s+trees=(\d{1,7})\s+unit=(\d{1,6})(?:\.(\d{1,2}))?(?=[\s;]|$)/.exec(memo);
  if (!m) return null;
  const trees = Number(m[1]);
  const unitCents = Number(m[2]) * 100 + Number((m[3] ?? "").padEnd(2, "0"));
  if (trees < 1 || trees > MAX_TREES || unitCents < 1) return null;
  return { trees, unitCents };
}

/** What N trees at P cost, in USDC base units. */
export function orderCost(trees: number, unitCents: number): bigint {
  return BigInt(trees) * BigInt(unitCents) * UNITS_PER_CENT;
}

export interface PriceEntry {
  cents: number;
  /** Unix seconds, start of the UTC day. */
  announcedAt: number;
  effectiveFrom: number;
}

function day(s: unknown, field: string): number {
  if (typeof s !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(s)) throw new Error(`pricing.json: ${field} is not a YYYY-MM-DD date (${String(s)})`);
  const t = Date.parse(`${s}T00:00:00Z`);
  if (!Number.isFinite(t)) throw new Error(`pricing.json: ${field} is not a date (${s})`);
  return t / 1000;
}

function cents(v: unknown, field: string): number {
  const n = Number(v);
  const c = Math.round(n * 100);
  if (!Number.isFinite(n) || n <= 0 || Math.abs(n * 100 - c) > 1e-6) throw new Error(`pricing.json: ${field} is not a price in whole cents (${String(v)})`);
  return c;
}

/**
 * Every price pricing.json has published, oldest first. Throws on anything it
 * cannot read: guessing a price list would refuse real orders or accept dust.
 */
export function priceList(pricing: unknown): PriceEntry[] {
  const p = pricing as { usdPerTree?: unknown; announcedAt?: unknown; effectiveFrom?: unknown; history?: unknown } | null;
  if (!p || typeof p !== "object") throw new Error("pricing.json is not an object");
  const entry = (e: { usdPerTree?: unknown; announcedAt?: unknown; effectiveFrom?: unknown }, where: string): PriceEntry => {
    const effectiveFrom = day(e.effectiveFrom, `${where}.effectiveFrom`);
    const announcedAt = e.announcedAt === undefined ? effectiveFrom : day(e.announcedAt, `${where}.announcedAt`);
    if (announcedAt > effectiveFrom) throw new Error(`pricing.json: ${where} is announced after it takes effect`);
    return { cents: cents(e.usdPerTree, `${where}.usdPerTree`), announcedAt, effectiveFrom };
  };
  if (p.history !== undefined && !Array.isArray(p.history)) throw new Error("pricing.json: history is not a list");
  const list = [...((p.history as object[] | undefined) ?? []).map((e, i) => entry(e, `history[${i}]`)), entry(p, "current")];
  list.sort((a, b) => a.effectiveFrom - b.effectiveFrom);
  for (let i = 1; i < list.length; i++) {
    if (list[i].effectiveFrom === list[i - 1].effectiveFrom) throw new Error("pricing.json: two prices take effect on the same day");
  }
  return list;
}

/** The unit prices, in cents, an order paid at `at` (unix seconds) may carry. */
export function pricesAcceptedAt(prices: readonly PriceEntry[], at: number): number[] {
  const out = new Set<number>();
  prices.forEach((p, i) => {
    const next = prices[i + 1];
    const until = next ? next.effectiveFrom + GRACE_S : Infinity;
    if (at >= p.announcedAt && at < until) out.add(p.cents);
  });
  return [...out];
}

interface TokenBalance { accountIndex: number; uiTokenAmount: { amount: string } }
export interface BalancesTx {
  transaction: { message: { accountKeys: { pubkey: { toString(): string } | string }[] } };
  meta: { preTokenBalances?: TokenBalance[] | null; postTokenBalances?: TokenBalance[] | null } | null;
}

/**
 * What `account` gained in this transaction, in base units, read from the
 * balances before and after. 0 or less means nothing came in: money moving
 * out, or a transfer to someone else that only carries our memo.
 */
export function receivedBy(tx: BalancesTx, account: string): bigint {
  const keys = tx.transaction.message.accountKeys;
  const at = (b: TokenBalance) => String(keys[b.accountIndex]?.pubkey) === account;
  const before = tx.meta?.preTokenBalances?.find(at)?.uiTokenAmount.amount ?? "0";
  const after = tx.meta?.postTokenBalances?.find(at)?.uiTokenAmount.amount ?? "0";
  return BigInt(after) - BigInt(before);
}

export type OrderVerdict =
  | { ok: true; trees: number; unitCents: number; /** Received beyond the order's cost, base units. */ overpaid: bigint }
  | { ok: false; reason: string };

const usd = (units: bigint) => `$${(Number(units) / 1e6).toFixed(6).replace(/0{1,4}$/, "")}`;

/**
 * Whether a payment counts as an order, and for how many trees.
 *
 *   memo      the transaction's memo
 *   received  USDC base units the treasury account gained in that transaction
 *   at        block time, unix seconds (0 or missing is refused: no time, no price)
 */
export function judgeOrder(memo: string | null | undefined, received: bigint, at: number | null | undefined, prices: readonly PriceEntry[]): OrderVerdict {
  const o = parseOrderMemo(memo);
  if (!o) return { ok: false, reason: "the memo is not a readable order" };
  if (!at || at <= 0) return { ok: false, reason: "the transaction has no block time, so its price cannot be checked" };
  const accepted = pricesAcceptedAt(prices, at);
  if (!accepted.includes(o.unitCents)) {
    const shown = accepted.map((c) => `$${(c / 100).toFixed(2)}`).join(" or ") || "none";
    return { ok: false, reason: `unit price $${(o.unitCents / 100).toFixed(2)} was not the published price then (${shown})` };
  }
  const cost = orderCost(o.trees, o.unitCents);
  if (received < cost) return { ok: false, reason: `paid ${usd(received)}, ${o.trees} tree${o.trees === 1 ? "" : "s"} at $${(o.unitCents / 100).toFixed(2)} cost ${usd(cost)}` };
  return { ok: true, trees: o.trees, unitCents: o.unitCents, overpaid: received - cost };
}
