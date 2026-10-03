import { test } from "node:test";
import assert from "node:assert/strict";
import { cancels, parseRefundMemo, refundedOrders, refundIn, refundMemo, windowEnds, withinWindow, type PaidOrder, type ParsedTxLike } from "../src/refund.ts";

const TREASURY = "TreasuryUsdcAccount1111111111111111111111111";
const USDC = "4zMMC9srt5Ri5X14GAgXhaHii3GnPAEERYPJgZJDncDU";
const order: PaidOrder = { signature: "ORDERSIG", payer: "Buyer111", from: "BuyerUsdc111", mint: USDC, amount: 15_000_000n };

const tx = (opts: { memo?: string; inner?: boolean; dest?: string; amount?: string; err?: unknown; source?: string }): ParsedTxLike => {
  const memoIx = { program: "spl-memo", programId: "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr", parsed: opts.memo ?? refundMemo("ORDERSIG") };
  const transfer = {
    program: "spl-token",
    programId: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA",
    parsed: { type: "transferChecked", info: { source: opts.source ?? TREASURY, destination: opts.dest ?? "BuyerUsdc111", mint: USDC, tokenAmount: { amount: opts.amount ?? "15000000" } } },
  };
  const top = opts.inner ? [{ programId: "SQDS4ep65T869zMMBKyuUq6aD6EgTu8psMjkvj52pCf" }] : [memoIx, transfer];
  return {
    transaction: { signatures: ["REFUNDSIG"], message: { instructions: top } },
    meta: { err: opts.err ?? null, innerInstructions: opts.inner ? [{ instructions: [transfer, memoIx] }] : [] },
  };
};

test("the memo names the order and survives the RPC's length prefix", () => {
  assert.equal(refundMemo("abc"), "sapling:refund:v1 order=abc");
  assert.equal(parseRefundMemo("[44] sapling:refund:v1 order=abc"), "abc");
  assert.equal(parseRefundMemo("sapling:plant:v1 trees=3 unit=1.50"), null);
  assert.equal(parseRefundMemo("sapling:refund:v1 order="), null);
});

test("the window is 14 days from payment, counted on the request", () => {
  const paid = 1_700_000_000;
  assert.ok(withinWindow(paid, paid + 14 * 86_400));
  assert.ok(!withinWindow(paid, paid + 14 * 86_400 + 1));
  assert.ok(!withinWindow(paid, paid - 1));
  assert.equal(windowEnds(paid), paid + 14 * 86_400);
});

test("a refund is read from a direct transaction and from a Squads execution", () => {
  for (const inner of [false, true]) {
    const r = refundIn(tx({ inner }), TREASURY, USDC);
    assert.deepEqual(r, { signature: "REFUNDSIG", order: "ORDERSIG", to: "BuyerUsdc111", mint: USDC, amount: 15_000_000n });
    assert.ok(cancels(order, r!));
  }
});

test("only the exact amount back to the paying account cancels the order", () => {
  assert.ok(!cancels(order, refundIn(tx({ amount: "14999999" }), TREASURY, USDC)!), "short refund");
  assert.ok(!cancels(order, refundIn(tx({ dest: "SomeoneElse" }), TREASURY, USDC)!), "wrong wallet");
  assert.ok(!cancels(order, refundIn(tx({ memo: refundMemo("OTHER") }), TREASURY, USDC)!), "other order");
  assert.equal(refundIn(tx({ source: "NotTheTreasury" }), TREASURY, USDC), null, "not out of the treasury");
  assert.equal(refundIn(tx({ err: { x: 1 } }), TREASURY, USDC), null, "failed transaction");
  assert.equal(refundIn(tx({ memo: "hello" }), TREASURY, USDC), null, "no refund memo");
});

test("refundedOrders picks out only the cancelled orders", () => {
  const other: PaidOrder = { ...order, signature: "SECOND" };
  const r = refundIn(tx({}), TREASURY, USDC)!;
  assert.deepEqual([...refundedOrders([order, other], [r])], ["ORDERSIG"]);
});
