/* Bir sipariş ancak ödenen tutar ağaç x birim fiyatı karşılıyorsa ve birim fiyat o gün yayımlanmış fiyatsa sayılır (24 Ekim denetimi). */

import { test } from "node:test";
import { needs } from "./needs.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { judgeOrder, orderCost, parseOrderMemo, priceList, pricesAcceptedAt } from "../src/order.ts";
import { allSignatures, readOrders, receivedBy, reportRefused } from "../src/order-read.ts";
import { refundMemo } from "../src/refund.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = join(HERE, "..");
const day = (s: string) => Date.parse(`${s}T00:00:00Z`) / 1000;
const PRICES = priceList({ usdPerTree: 1.5, announcedAt: "2026-07-24", effectiveFrom: "2026-08-23" });
const NOV = day("2026-11-08");

test("the memo is read strictly: whole trees, a price in cents, nothing smuggled", () => {
  assert.deepEqual(parseOrderMemo("[51] sapling:plant:v1 trees=10 unit=1.50 terms=2026-10-03"), { trees: 10, unitCents: 150 });
  assert.deepEqual(parseOrderMemo("sapling:plant:v1 trees=3 unit=1.5"), { trees: 3, unitCents: 150 });
  assert.deepEqual(parseOrderMemo("[10] other; [34] sapling:plant:v1 trees=2 unit=1.50; [5] x"), { trees: 2, unitCents: 150 });
  for (const bad of [
    "sapling:plant:v1 trees=1000 unit=0.000001", "sapling:plant:v1 trees=1 unit=1e-6", "sapling:plant:v1 trees=0 unit=1.50",
    "sapling:plant:v1 trees=10 unit=0", "sapling:plant:v1 trees=-1 unit=1.50", "sapling:plant:v1 trees=1.5 unit=1.50",
    "sapling:plant:v1 trees=99999999 unit=1.50", "xsapling:plant:v1 trees=1 unit=1.50", "sapling:plant:v1 trees=1", "",
  ]) assert.equal(parseOrderMemo(bad), null, bad);
  assert.equal(parseOrderMemo(null), null);
});

test("cost is exact integer USDC: 10 trees at $1.50 is 15,000,000 base units", () => {
  assert.equal(orderCost(10, 150), 15_000_000n);
  assert.equal(orderCost(1_000_000, 99_999_999), 999_999_990_000_000_000n);
});

test("dust with a big memo is refused; the exact amount and an overpayment count only the memo's trees", () => {
  const memo = "sapling:plant:v1 trees=1000 unit=1.50";
  const dust = judgeOrder(memo, 1n, NOV, PRICES);
  assert.equal(dust.ok, false);
  assert.match((dust as { reason: string }).reason, /paid \$0\.000001, 1000 trees at \$1\.50 cost \$1500\.00/);
  assert.equal(judgeOrder(memo, 1_499_999_999n, NOV, PRICES).ok, false, "one base unit short");
  assert.deepEqual(judgeOrder(memo, 1_500_000_000n, NOV, PRICES), { ok: true, trees: 1000, unitCents: 150, overpaid: 0n });
  assert.deepEqual(judgeOrder("sapling:plant:v1 trees=1 unit=1.50", 3_000_000n, NOV, PRICES), { ok: true, trees: 1, unitCents: 150, overpaid: 1_500_000n });
});

test("a unit price we never published is refused even when it is paid in full", () => {
  const cheap = judgeOrder("sapling:plant:v1 trees=1000 unit=0.01", 10_000_000n, NOV, PRICES);
  assert.equal(cheap.ok, false);
  assert.match((cheap as { reason: string }).reason, /\$0\.01 was not the published price then \(\$1\.50\)/);
  assert.equal(judgeOrder("sapling:plant:v1 trees=1 unit=2.00", 2_000_000n, NOV, PRICES).ok, false, "a higher price is not ours either");
  assert.equal(judgeOrder("sapling:plant:v1 trees=1 unit=1.50", 1_500_000n, day("2026-07-01"), PRICES).ok, false, "before any price was announced");
  assert.equal(judgeOrder("sapling:plant:v1 trees=1 unit=1.50", 1_500_000n, 0, PRICES).ok, false, "no block time");
});

test("a price change: the new price from its announcement, the old one until a day after the new one starts", () => {
  const list = priceList({
    usdPerTree: 2, announcedAt: "2027-01-01", effectiveFrom: "2027-02-01",
    history: [{ usdPerTree: 1.5, announcedAt: "2026-07-24", effectiveFrom: "2026-08-23" }],
  });
  assert.deepEqual(pricesAcceptedAt(list, day("2026-12-31")), [150]);
  assert.deepEqual(pricesAcceptedAt(list, day("2027-01-15")).sort(), [150, 200]);
  assert.deepEqual(pricesAcceptedAt(list, day("2027-02-01") + 3600).sort(), [150, 200], "grace for a page opened before the change");
  assert.deepEqual(pricesAcceptedAt(list, day("2027-02-02")), [200]);
});

test("a price file that cannot be read stops the run instead of guessing", () => {
  for (const bad of [
    null, {}, { usdPerTree: "abc", effectiveFrom: "2026-08-23" }, { usdPerTree: 1.505, effectiveFrom: "2026-08-23" },
    { usdPerTree: 1.5, effectiveFrom: "23 Aug" }, { usdPerTree: 1.5, effectiveFrom: "2026-08-23", announcedAt: "2026-09-01" },
    { usdPerTree: 1.5, effectiveFrom: "2026-08-23", history: "x" },
    { usdPerTree: 2, effectiveFrom: "2026-08-23", history: [{ usdPerTree: 1.5, effectiveFrom: "2026-08-23" }] },
  ]) assert.throws(() => priceList(bad), undefined, JSON.stringify(bad));
});

test("the published pricing.json parses and accepts what /plant and the app write today", needs("site"), () => {
  const file = JSON.parse(fs.readFileSync(join(ROOT, "..", "Sapling Network", "sapling-v6", "pricing.json"), "utf8"));
  const list = priceList(file);
  const memo = `sapling:plant:v1 trees=10 unit=${Number(file.usdPerTree).toFixed(2)} terms=2026-10-03`;
  assert.equal(judgeOrder(memo, orderCost(10, Math.round(file.usdPerTree * 100)), NOV, list).ok, true);
});

/* ----------------------------------------------------------- reading the chain */

const TREASURY = "TreasuryUsdc1111111111111111111111111111111";
const USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const TOKEN = "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA";
const pk = (s: string) => ({ toString: () => s, toBase58: () => s });

interface Fixture { sig: string; memo: string; buyer: string; inUnits?: bigint; outUnits?: bigint; at?: number; refundOf?: string }

function txOf(f: Fixture) {
  const gain = (f.inUnits ?? 0n) - (f.outUnits ?? 0n);
  const before = 100_000_000n;
  const memoIx = { program: "spl-memo", programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", parsed: f.memo };
  const transfer = f.refundOf
    ? { program: "spl-token", programId: TOKEN, parsed: { type: "transferChecked", info: { source: TREASURY, destination: `${f.buyer}Usdc`, mint: USDC, tokenAmount: { amount: String(f.outUnits) } } } }
    : { program: "spl-token", programId: TOKEN, parsed: { type: "transferChecked", info: { source: `${f.buyer}Usdc`, destination: TREASURY, mint: USDC, tokenAmount: { amount: String(f.inUnits ?? 0n) } } } };
  return {
    transaction: { signatures: [f.sig], message: { accountKeys: [{ pubkey: pk(f.buyer), signer: true }, { pubkey: pk(TREASURY), signer: false }], instructions: [transfer, memoIx] } },
    meta: {
      err: null, innerInstructions: [],
      preTokenBalances: [{ accountIndex: 1, owner: "Vault", uiTokenAmount: { amount: String(before) } }],
      postTokenBalances: [{ accountIndex: 1, owner: "Vault", uiTokenAmount: { amount: String(before + gain) } }],
    },
  };
}

function fakeConn(fixtures: Fixture[], pageSize = 1000) {
  const newestFirst = [...fixtures].reverse();
  let calls = 0;
  return {
    calls: () => calls,
    async getSignaturesForAddress(_a: unknown, o: { limit: number; before?: string }) {
      calls++;
      const from = o.before ? newestFirst.findIndex((f) => f.sig === o.before) + 1 : 0;
      return newestFirst.slice(from, from + Math.min(o.limit, pageSize)).map((f) => ({
        signature: f.sig, err: null, blockTime: f.at ?? NOV, memo: f.refundOf ? null : `[${f.memo.length}] ${f.memo}`, slot: 0,
      }));
    },
    async getParsedTransaction(sig: string) {
      const f = fixtures.find((x) => x.sig === sig);
      return f ? txOf(f) : null;
    },
  };
}

test("readOrders: dust, a withdrawal and a refunded order are not counted; real orders are, oldest first", async () => {
  const fixtures: Fixture[] = [
    { sig: "GOOD1", memo: "sapling:plant:v1 trees=10 unit=1.50", buyer: "Ada", inUnits: 15_000_000n, at: NOV - 300 },
    { sig: "DUST", memo: "sapling:plant:v1 trees=1000 unit=1.50", buyer: "Eve", inUnits: 1n, at: NOV - 200 },
    { sig: "CHEAP", memo: "sapling:plant:v1 trees=1000 unit=0.01", buyer: "Eve", inUnits: 10_000_000n, at: NOV - 150 },
    { sig: "WITHDRAW", memo: "sapling:plant:v1 trees=50 unit=1.50", buyer: "Mallory", outUnits: 5_000_000n, at: NOV - 100 },
    { sig: "REFUNDME", memo: "sapling:plant:v1 trees=2 unit=1.50", buyer: "Bob", inUnits: 3_000_000n, at: NOV - 50 },
    // Paid back to Bob's own USDC account, the exact amount, as src/refund.ts requires.
    { sig: "REFUND", memo: refundMemo("REFUNDME"), buyer: "Bob", outUnits: 3_000_000n, refundOf: "REFUNDME", at: NOV - 40 },
    { sig: "GOOD2", memo: "sapling:plant:v1 trees=1 unit=1.50 terms=2026-10-03", buyer: "Bob", inUnits: 1_500_000n, at: NOV - 10 },
  ];
  const book = await readOrders(fakeConn(fixtures) as never, pk(TREASURY) as never, USDC, PRICES);
  assert.deepEqual(book.orders.map((o) => [o.signature, o.buyer, o.trees]), [["GOOD1", "Ada", 10], ["GOOD2", "Bob", 1]]);
  assert.deepEqual(book.refused.map((r) => r.signature), ["DUST", "CHEAP", "WITHDRAW"]);
  assert.equal(book.refused[2].reason, "no USDC came into the treasury");
  assert.equal(book.refunded, 1);
  const lines: string[] = [];
  reportRefused(book.refused, (l) => lines.push(l));
  assert.match(lines[0], /3 payments with an order memo NOT counted/);
  assert.ok(lines.some((l) => /DUST.*paid \$0\.000001/.test(l)));
});

test("the treasury history is read past the first page, so old orders are not dropped", async () => {
  const fixtures: Fixture[] = Array.from({ length: 7 }, (_, i) => ({ sig: `S${i}`, memo: "sapling:plant:v1 trees=1 unit=1.50", buyer: `B${i}`, inUnits: 1_500_000n, at: NOV - 100 + i }));
  const conn = fakeConn(fixtures);
  const sigs = await allSignatures(conn as never, pk(TREASURY) as never, 3);
  assert.deepEqual(sigs.map((s) => s.signature), ["S6", "S5", "S4", "S3", "S2", "S1", "S0"]);
  assert.equal(conn.calls(), 3, "pages of 3, 3 and 1");
});

test("a listed transaction the RPC cannot return stops the run rather than leaving a buyer out", async () => {
  const conn = fakeConn([{ sig: "GONE", memo: "sapling:plant:v1 trees=1 unit=1.50", buyer: "Ada", inUnits: 1_500_000n }]);
  conn.getParsedTransaction = async () => null;
  await assert.rejects(readOrders(conn as never, pk(TREASURY) as never, USDC, PRICES), /could not be read/);
});

test("receivedBy is the treasury's own balance change, whatever the memo says", () => {
  assert.equal(receivedBy(txOf({ sig: "x", memo: "", buyer: "A", inUnits: 7n }) as never, TREASURY), 7n);
  assert.equal(receivedBy(txOf({ sig: "x", memo: "", buyer: "A", outUnits: 7n }) as never, TREASURY), -7n);
  assert.equal(receivedBy(txOf({ sig: "x", memo: "", buyer: "A", inUnits: 7n }) as never, "SomeoneElse"), 0n);
});

test("no script reads trees from an order memo with its own pattern: they all go through src/order.ts", needs("site"), () => {
  for (const dir of ["scripts", "src"]) {
    for (const f of fs.readdirSync(join(ROOT, dir)).filter((n) => n.endsWith(".ts") && n !== "order.ts")) {
      const text = fs.readFileSync(join(ROOT, dir, f), "utf8");
      assert.doesNotMatch(text, /trees=\(\\d/, `${dir}/${f} parses the order memo itself`);
    }
  }
  // The desk mints too; it reads orders through window.SaplingOps.judgeOrder.
  const desk = fs.readFileSync(join(ROOT, "..", "Sapling Network", "sapling-v6", "ops", "index.html"), "utf8");
  assert.doesNotMatch(desk, /trees=\(\\d/, "the desk parses the order memo itself");
  assert.match(desk, /O\.judgeOrder\(/, "the desk no longer judges orders");
  // The receipt says "funded" in our name; it reads through window.SaplingOrder (order-rule.js).
  const receipt = fs.readFileSync(join(ROOT, "..", "Sapling Network", "sapling-v6", "receipt", "index.html"), "utf8");
  assert.match(receipt, /<script src="\/order-rule\.js"><\/script>/, "the receipt does not load the order rule");
  assert.match(receipt, /R\.judgeOrder\(/, "the receipt no longer judges orders");
  assert.match(receipt, /R\.receivedBy\(tx, treasury\)/, "the receipt no longer checks the money reached the treasury");
  assert.doesNotMatch(receipt, /indexOf\("trees="\)/, "the receipt parses the order memo itself");
});
