/* Beta sayimi: tutarlar yayimlanan kosullarla ve uygulamadaki listeyle ayni; zincir gorevleri elle isaretlenemiyor. */

import { test } from "node:test";
import { needs } from "./needs.ts";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { BONUS_POOL, BONUS_SAPN, dayStart, parseBetaFile, tally, TASK_SAPN, type BetaFile, type ChainFacts } from "../src/beta.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const A = "7iuiwJWKNCqWm6xx9YCLu8q9RLtMUBPumMuFDCtoLRWm";
const B = "DZnpyrsmVJhYrjDB4mHSgM9ydJyDYT8ZRnmFftryjENs";
const L = "Db5DhXSFsrJD5jMbit13pRFhyqFeZJJGDfkuQQ4zGUgD";
const day = (d: string) => dayStart(d);

const file = (over: Partial<BetaFile> = {}): BetaFile =>
  parseBetaFile({
    schema: "sapling/beta-testers/v1",
    starts: "2026-10-10",
    ends: "2026-10-30",
    events: ["EVT-2026-10-BETA"],
    testers: [{ handle: "a", wallet: A, joined: "2026-10-10" }],
    ...over,
  });
const none: ChainFacts = { orders: [], sessions: [] };

test("the nine tasks add up to 1,500 SAPN, as in the terms and in the app", needs("site", "app"), () => {
  assert.equal(Object.values(TASK_SAPN).reduce((a, b) => a + b, 0), 1500);
  const app = readFileSync(join(HERE, "..", "..", "sapling-field", "src", "beta", "tasks.ts"), "utf8");
  const pairs = Object.fromEntries([...app.matchAll(/id: "(\w+)", sapn: (\d+)/g)].map((m) => [m[1], Number(m[2])]));
  assert.deepEqual(pairs, { ...TASK_SAPN }, "sapling-field/src/beta/tasks.ts lists different tasks or amounts");
  const terms = readFileSync(join(HERE, "..", "..", "Sapling Network", "build_legal.py"), "utf8");
  assert.match(terms, /pool of 12,500 SAPN/);
  assert.equal(BONUS_POOL, 12_500);
});

test("chain tasks cannot be ticked by hand", () => {
  assert.throws(() => file({ testers: [{ handle: "a", wallet: A, joined: "2026-10-10", done: ["buy"] }] }), /read from the chain/);
  assert.throws(() => file({ testers: [{ handle: "a", wallet: A, joined: "2026-10-10" }, { handle: "b", wallet: A, joined: "2026-10-10" }] }), /listed twice/);
  assert.throws(() => file({ starts: "2026-10-31" }), /ends before it starts/);
  assert.throws(() => parseBetaFile({ schema: "x" }), /schema/);
});

test("orders, refunds and the event are read from the chain, inside the beta", () => {
  const chain: ChainFacts = {
    orders: [
      { signature: "s1", payer: A, paidAt: day("2026-10-09"), refunded: true }, // before the beta
      { signature: "s2", payer: A, paidAt: day("2026-10-12") + 60, refunded: false },
      { signature: "s3", payer: B, paidAt: day("2026-10-12"), refunded: true }, // someone else
    ],
    sessions: [{ capturer: A, lead: L, event: "EVT-2026-10-BETA", sealedAt: day("2026-10-20") }],
  };
  const r = tally(file(), chain, day("2026-10-15")).rows[0];
  assert.equal(r.tasks.buy, "chain");
  assert.equal(r.tasks.refund, "", "the refunded order was paid before the beta");
  assert.equal(r.tasks.event, "chain");
  assert.equal(r.tasks.wallet, "worked out");
  assert.equal(r.tasks.stay, "", "day 6 is not 14 days");
  assert.equal(r.tasksSapn, 150 + 200 + 100);
});

test("a session at another event, or signed off by the tester themselves, does not count", () => {
  const r = tally(file(), { orders: [], sessions: [
    { capturer: A, lead: L, event: "EVT-OTHER", sealedAt: day("2026-10-20") },
    { capturer: A, lead: A, event: "EVT-2026-10-BETA", sealedAt: day("2026-10-20") },
  ] }, day("2026-10-21")).rows[0];
  assert.equal(r.tasks.event, "");
});

test("14 days in the test: worked out from the join date, lost by leaving early", () => {
  assert.equal(tally(file(), none, day("2026-10-24")).rows[0].tasks.stay, "worked out");
  assert.equal(tally(file(), none, day("2026-10-24")).rows[0].trees, 5, "the 14 days bring 5 trees");
  assert.equal(tally(file(), none, day("2026-10-23")).rows[0].trees, 0);
  assert.equal(tally(file(), none, day("2026-10-23")).rows[0].tasks.stay, "");
  const left = tally(file({ testers: [{ handle: "a", wallet: A, joined: "2026-10-10", left: "2026-10-15", done: ["intro", "practice"] }] }), {
    orders: [{ signature: "s", payer: A, paidAt: day("2026-10-20"), refunded: false }],
    sessions: [],
  }, day("2026-10-30")).rows[0];
  assert.equal(left.tasks.stay, "");
  assert.equal(left.tasks.buy, "", "an order after leaving does not count");
  assert.equal(left.tasksSapn, 200, "tasks before leaving are paid");
  assert.match(left.notes.join(), /left before 14 days/);
});

test("removed testers earn nothing, and bonuses stop when the pool runs out", () => {
  const security = (date: string) => ({ level: "security" as const, date, note: "x" });
  const f = file({
    testers: [
      { handle: "a", wallet: A, joined: "2026-10-10", done: ["intro"], bonus: [security("2026-10-11"), security("2026-10-12"), security("2026-10-13"), security("2026-10-14")] },
      { handle: "b", wallet: B, joined: "2026-10-10", bonus: [security("2026-10-15"), { level: "minor", date: "2026-10-16", note: "y" }] },
      { handle: "c", wallet: L, joined: "2026-10-10", done: ["intro"], out: "two accounts", bonus: [security("2026-10-10")] },
    ],
  });
  const t = tally(f, none, day("2026-10-12"));
  const [a, b, c] = t.rows;
  assert.equal(c.total, 0);
  assert.equal(c.trees, 0, "a removed tester gets no trees either");
  assert.equal(a.bonusSapn, 4 * BONUS_SAPN.security);
  assert.equal(b.bonusSapn, BONUS_SAPN.security, "the fifth security bonus fills the pool; the minor one after it is not paid");
  assert.match(b.notes.join(), /pool had run out/);
  assert.deepEqual(t.pool, { asked: 5 * 2500 + 250, paid: 12_500, left: 0 });
  assert.equal(t.total, a.total + b.total);
});
