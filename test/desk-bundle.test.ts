/* Masa (/ops) ve herkese açık sayfalar kuralları kendi kopyalarından değil, buradaki kaynaktan derlenen paketlerden okur; paket bayatsa ya da kuralı farklı uyguluyorsa test düşer. */

import { test } from "node:test";
import { needs } from "./needs.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

import { DESK_BUNDLE, SITE_BUNDLE, deskBundle, lf, siteBundle } from "../scripts/build-desk-bundle.ts";
import { judgeOrder, priceList } from "../src/order.ts";
import { NETWORKS, treasuryUsdcAccount } from "../src/treasury.ts";

test("the desk's sapling-ops.js and the site's order-rule.js are built from the current source (npm run build:desk)", needs("site"), async () => {
  assert.equal(lf(fs.readFileSync(DESK_BUNDLE, "utf8")), lf(await deskBundle()), "sapling-ops.js is out of date: run npm run build:desk");
  assert.equal(lf(fs.readFileSync(SITE_BUNDLE, "utf8")), lf(await siteBundle()), "order-rule.js is out of date: run npm run build:desk");
});

function load(file: string, name: string): any {
  const sandbox: Record<string, unknown> = {};
  vm.runInNewContext(`${fs.readFileSync(file, "utf8")}; this.${name} = ${name};`, sandbox);
  return sandbox[name];
}

test("the desk and the public pages judge orders exactly as the scripts do", needs("site"), () => {
  const pricing = { usdPerTree: 1.5, announcedAt: "2026-07-24", effectiveFrom: "2026-08-23" };
  const at = Date.parse("2026-11-08T00:00:00Z") / 1000;
  const cases: [string, bigint][] = [
    ["sapling:plant:v1 trees=1000 unit=1.50", 1n],
    ["sapling:plant:v1 trees=1000 unit=1.50", 1_500_000_000n],
    ["sapling:plant:v1 trees=1000 unit=0.01", 10_000_000n],
    ["[51] sapling:plant:v1 trees=10 unit=1.50 terms=2026-10-03", 16_000_000n],
    ["sapling:plant:v1 trees=1 unit=1e-6", 5n],
  ];
  // The bundles run in another realm, so compare as JSON with bigints spelled out.
  const j = (v: unknown) => JSON.stringify(v, (_k, x) => (typeof x === "bigint" ? `${x}n` : x));
  for (const r of [load(DESK_BUNDLE, "SaplingOps"), load(SITE_BUNDLE, "SaplingOrder")]) {
    for (const [memo, paid] of cases) {
      assert.equal(j(r.judgeOrder(memo, paid, at, r.priceList(pricing))), j(judgeOrder(memo, paid, at, priceList(pricing))), memo);
    }
  }
  const desk = load(DESK_BUNDLE, "SaplingOps");
  for (const name of ["validate", "allocate", "outstandingByOrder", "perBuyer", "canonicalize", "receivedBy", "refundIn", "orderPaymentIn", "refundedOrders", "certificatesHeld"]) {
    assert.equal(typeof desk[name], "function", name);
  }
});

test("the treasury accounts the public pages check against are the derived ones", needs("site"), () => {
  const site = load(SITE_BUNDLE, "SaplingOrder");
  assert.equal(site.TREASURY_USDC.mainnet, treasuryUsdcAccount(NETWORKS.mainnet));
  assert.equal(site.TREASURY_USDC.devnet, treasuryUsdcAccount(NETWORKS.devnet));
});
