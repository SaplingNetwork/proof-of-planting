/* Herkese açık sipariş defteri (orders.json + sonrası tarayıcıda): memoyla şişirilemez; iade, eski ya da yeni, siparişi düşürür. */

import { test } from "node:test";
import { needs } from "./needs.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ORDERS_SCHEMA, judgeTransaction, parseOrdersFile, totals, withNewer, type OrdersFile, type PublishedOrder } from "../src/order-book.ts";
import { priceList } from "../src/order.ts";
import { refundMemo } from "../src/refund.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "..", "Sapling Network", "sapling-v6");
const TREASURY = "5kcti6RfrZzVZzVmS741KsXhZBX2MhZmfQo6nA2N3XHw";
const MINT = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const BUYER = "Dj5hgRLjFm6WigycUyQpQi7wRgbXV2gWg4Zutaf29gUL";
const BUYER_USDC = "88PbGPwoskiSyZVexziYr2aUb5BXbGNkAx68FevAKocv";
const sig = (c: string) => c.repeat(88);
const PRICES = priceList({ usdPerTree: 1.5, announcedAt: "2026-07-24", effectiveFrom: "2026-08-23" });
const AT = Date.parse("2026-11-08T00:00:00Z") / 1000;

function tx(opts: { memo: string; inUnits?: bigint; outUnits?: bigint; refund?: boolean }) {
  const gain = (opts.inUnits ?? 0n) - (opts.outUnits ?? 0n);
  const amount = String(opts.refund ? opts.outUnits : opts.inUnits ?? 0n);
  const transfer = { program: "spl-token", programId: TOKEN, parsed: { type: "transferChecked", info: opts.refund
    ? { source: TREASURY, destination: BUYER_USDC, mint: MINT, tokenAmount: { amount } }
    : { source: BUYER_USDC, destination: TREASURY, mint: MINT, tokenAmount: { amount } } } };
  return {
    transaction: { signatures: ["x"], message: { accountKeys: [{ pubkey: BUYER, signer: true }, { pubkey: TREASURY, signer: false }], instructions: [transfer, { program: "spl-memo", parsed: opts.memo }] } },
    meta: { err: null, innerInstructions: [],
      preTokenBalances: [{ accountIndex: 1, uiTokenAmount: { amount: "100000000" } }],
      postTokenBalances: [{ accountIndex: 1, uiTokenAmount: { amount: String(100_000_000n + gain) } }] },
  };
}

const order = (c: string, trees: number, at = AT): PublishedOrder =>
  ({ signature: sig(c), buyer: BUYER, from: BUYER_USDC, amount: String(trees * 1_500_000), trees, unitCents: 150, at });
const file = (orders: PublishedOrder[]): OrdersFile =>
  ({ schema: ORDERS_SCHEMA, network: "devnet", treasury: TREASURY, mint: MINT, generatedAt: "2026-12-15T00:00:00.000Z", through: sig("Z"), orders, refunded: 0, refused: 0 });

test("a transaction is judged by the desk's rule: dust and withdrawals are refused, a real order counts", () => {
  const ok = judgeTransaction(sig("A"), "[35] sapling:plant:v1 trees=10 unit=1.50", AT, tx({ memo: "sapling:plant:v1 trees=10 unit=1.50", inUnits: 15_000_000n }) as never, TREASURY, MINT, PRICES);
  assert.deepEqual(ok, { kind: "order", order: { signature: sig("A"), buyer: BUYER, from: BUYER_USDC, amount: "15000000", trees: 10, unitCents: 150, at: AT } });
  const dust = judgeTransaction(sig("B"), "sapling:plant:v1 trees=1000000 unit=1.50", AT, tx({ memo: "x", inUnits: 1n }) as never, TREASURY, MINT, PRICES);
  assert.equal(dust.kind, "refused");
  const out = judgeTransaction(sig("C"), "sapling:plant:v1 trees=5 unit=1.50", AT, tx({ memo: "x", outUnits: 5n }) as never, TREASURY, MINT, PRICES);
  assert.deepEqual(out, { kind: "refused", reason: "no USDC came into the treasury" });
  const r = judgeTransaction(sig("D"), null, AT, tx({ memo: refundMemo(sig("A")), outUnits: 15_000_000n, refund: true }) as never, TREASURY, MINT, PRICES);
  assert.equal(r.kind, "refund");
});

test("the book plus newer orders, minus every order a refund cancels, oldest first", () => {
  const f = file([order("A", 10, AT - 100), order("B", 2, AT - 50)]);
  const refundOfA = { signature: sig("R"), order: sig("A"), to: BUYER_USDC, mint: MINT, amount: 15_000_000n };
  const shortRefund = { ...refundOfA, order: sig("B"), amount: 1n };
  const got = withNewer(f, [order("C", 1, AT), order("B", 2, AT - 50)], [refundOfA, shortRefund]);
  assert.deepEqual(got.map((o) => o.signature), [sig("B"), sig("C")], "A refunded, B not (short refund), C new, B not doubled");
  assert.deepEqual(totals(got), { orders: 2, trees: 3, cents: 450 });
});

test("a published file that is off in any way is refused, not shown", () => {
  const good = file([order("A", 1)]);
  assert.deepEqual(parseOrdersFile(JSON.parse(JSON.stringify(good))), good);
  for (const [what, bad] of [
    ["schema", { ...good, schema: "x" }], ["network", { ...good, network: "testnet" }],
    ["repeated", { ...good, orders: [order("A", 1), order("A", 1)] }], ["trees", { ...good, orders: [{ ...order("A", 1), trees: 0 }] }],
    ["from/amount", { ...good, orders: [{ ...order("A", 1), amount: null }] }], ["through", { ...good, through: "nope" }],
  ] as const) assert.throws(() => parseOrdersFile(bad), undefined, what);
});

test("the site's published orders.json reads back and matches its own totals", needs("site"), () => {
  const f = parseOrdersFile(JSON.parse(fs.readFileSync(join(SITE, "orders.json"), "utf8")));
  assert.equal(f.treasury, TREASURY);
  assert.ok(totals(f.orders).trees > 0);
});

test("/plant reads the judged book, not memos", needs("site"), () => {
  const page = fs.readFileSync(join(SITE, "plant", "index.html"), "utf8");
  assert.match(page, /<script src="\/order-rule\.js"><\/script>/);
  assert.match(page, /R\.parseOrdersFile\(/);
  assert.match(page, /R\.judgeTransaction\(/);
  assert.doesNotMatch(page, /trees=\(\\d/, "the page parses order memos itself");
  assert.doesNotMatch(page, /async function ordersFor/, "the memo reader is back");
});
