/* Masa (/ops) kuralları kendi kopyasından değil, buradaki kaynaktan derlenen paketten okur; paket bayatsa ya da kuralı farklı uyguluyorsa test düşer. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

import { DESK_BUNDLE, deskBundle } from "../scripts/build-desk-bundle.ts";
import { judgeOrder, priceList } from "../src/order.ts";

test("the desk's sapling-ops.js is built from the current source (npm run build:desk)", async () => {
  // Line endings aside: git on Windows may check the file out with CRLF.
  const lf = (s: string) => s.replace(/\r\n/g, "\n");
  assert.equal(lf(fs.readFileSync(DESK_BUNDLE, "utf8")), lf(await deskBundle()), "sapling-ops.js is out of date: run npm run build:desk");
});

test("the desk judges orders exactly as the scripts do", () => {
  const sandbox: { SaplingOps?: any } = {};
  vm.runInNewContext(`${fs.readFileSync(DESK_BUNDLE, "utf8")}; this.SaplingOps = SaplingOps;`, sandbox);
  const desk = sandbox.SaplingOps!;
  const pricing = { usdPerTree: 1.5, announcedAt: "2026-07-24", effectiveFrom: "2026-08-23" };
  const at = Date.parse("2026-11-08T00:00:00Z") / 1000;
  const cases: [string, bigint][] = [
    ["sapling:plant:v1 trees=1000 unit=1.50", 1n],
    ["sapling:plant:v1 trees=1000 unit=1.50", 1_500_000_000n],
    ["sapling:plant:v1 trees=1000 unit=0.01", 10_000_000n],
    ["[51] sapling:plant:v1 trees=10 unit=1.50 terms=2026-10-03", 16_000_000n],
    ["sapling:plant:v1 trees=1 unit=1e-6", 5n],
  ];
  for (const [memo, paid] of cases) {
    // The bundle runs in another realm, so compare as JSON with bigints spelled out.
    const j = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
    assert.equal(j(desk.judgeOrder(memo, paid, at, desk.priceList(pricing))), j(judgeOrder(memo, paid, at, priceList(pricing))), memo);
  }
  for (const name of ["validate", "allocate", "outstandingByOrder", "perBuyer", "canonicalize", "receivedBy", "refundIn", "orderPaymentIn", "refundedOrders"]) {
    assert.equal(typeof desk[name], "function", name);
  }
});
