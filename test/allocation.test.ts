import { test } from "node:test";
import assert from "node:assert/strict";
import { allocate, outstandingByOrder, perBuyer, type Order } from "../src/allocation.ts";

const DAY = 86400;
const o = (buyer: string, trees: number, day: number, sig = `${buyer}${day}`): Order =>
  ({ buyer, trees, at: day * DAY, signature: sig });

/* The case that prompted this module: six buyers, 150 trees owed, 100
   planted on the day the partner had capacity. */
const QUEUE: Order[] = [
  o("A", 15, 1), o("B", 7, 2), o("C", 3, 3), o("D", 75, 4), o("E", 30, 5), o("F", 20, 6),
];

test("a batch smaller than the queue is not an error — it fills what it can", () => {
  const plan = allocate(QUEUE, [], 100);
  assert.equal(plan.used, 100);
  assert.equal(plan.stillOwed, 50);
  assert.equal(plan.spare, 0);
});

test("the oldest orders are the ones that close", () => {
  const plan = allocate(QUEUE, [], 100);
  const got = Object.fromEntries(perBuyer(plan).map((p) => [p.buyer, p.trees]));
  assert.deepEqual(got, { A: 15, B: 7, C: 3, D: 75 });
});

test("the newest buyers get nothing rather than an arbitrary share", () => {
  /* This is the specific outcome asked for: planting 100 must not be
     recorded against E and F just because they are convenient. */
  const plan = allocate(QUEUE, [], 100);
  const got = perBuyer(plan).map((p) => p.buyer);
  assert.ok(!got.includes("E"));
  assert.ok(!got.includes("F"));
});

test("an order can be filled partly now and partly later", () => {
  const plan = allocate(QUEUE, [], 40);
  const got = Object.fromEntries(perBuyer(plan).map((p) => [p.buyer, p.trees]));
  assert.deepEqual(got, { A: 15, B: 7, C: 3, D: 15 });  // D: 15 of 75
  assert.equal(plan.stillOwed, 110);
});

test("the second batch continues where the first stopped", () => {
  const first = allocate(QUEUE, [], 40);
  const held = perBuyer(first).map((p) => ({ buyer: p.buyer, certificates: p.trees }));
  const second = allocate(QUEUE, held, 40);
  const got = Object.fromEntries(perBuyer(second).map((p) => [p.buyer, p.trees]));
  assert.deepEqual(got, { D: 40 });   // D had 15 of 75; next 40 go to D
  assert.equal(second.stillOwed, 70);
});

test("running the same batch twice hands out nothing the second time", () => {
  const first = allocate(QUEUE, [], 100);
  const held = perBuyer(first).map((p) => ({ buyer: p.buyer, certificates: p.trees }));
  const again = allocate(QUEUE, held, 100);
  assert.deepEqual(perBuyer(again), [{ buyer: "E", trees: 30 }, { buyer: "F", trees: 20 }]);
  assert.equal(again.used, 50);
});

test("planting more than is owed leaves spare rather than inventing buyers", () => {
  const plan = allocate(QUEUE, [], 500);
  assert.equal(plan.used, 150);
  assert.equal(plan.spare, 350);
  assert.equal(plan.stillOwed, 0);
});

test("a buyer's own certificates close their earliest order first", () => {
  const orders = [o("A", 10, 1, "first"), o("A", 10, 5, "second")];
  const lines = outstandingByOrder(orders, [{ buyer: "A", certificates: 10 }]);
  assert.equal(lines[0].order.signature, "first");
  assert.equal(lines[0].outstanding, 0);
  assert.equal(lines[1].outstanding, 10);
});

test("holding more certificates than ordered does not create negative demand", () => {
  const lines = outstandingByOrder([o("A", 5, 1)], [{ buyer: "A", certificates: 99 }]);
  assert.equal(lines[0].outstanding, 0);
});

test("orders placed in the same second still resolve to one stable order", () => {
  const a = { buyer: "A", trees: 1, at: 100, signature: "aaa" };
  const b = { buyer: "B", trees: 1, at: 100, signature: "bbb" };
  assert.equal(allocate([b, a], [], 1).lines[0].order.signature, "aaa");
  assert.equal(allocate([a, b], [], 1).lines[0].order.signature, "aaa");
});

test("every outstanding order appears in the plan, filled or not", () => {
  /* The panel shows the whole queue; an order left unfilled must still be
     visible rather than dropped. */
  const plan = allocate(QUEUE, [], 20);
  assert.equal(plan.lines.length, QUEUE.length);
  assert.equal(plan.lines.filter((l) => l.fromBatch === 0).length, 4);
});

test("a capacity of zero allocates nothing and reports the full debt", () => {
  const plan = allocate(QUEUE, [], 0);
  assert.equal(plan.used, 0);
  assert.equal(plan.stillOwed, 150);
});

test("nonsense capacity is treated as zero rather than throwing mid-run", () => {
  assert.equal(allocate(QUEUE, [], NaN).used, 0);
  assert.equal(allocate(QUEUE, [], -5).used, 0);
});

test("trees allocated never exceed trees planted", () => {
  for (const cap of [0, 1, 7, 33, 99, 150, 151]) {
    assert.ok(allocate(QUEUE, [], cap).used <= cap, `capacity ${cap}`);
  }
});
