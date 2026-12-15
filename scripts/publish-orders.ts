/**
 * Writes the published order book, sapling.network/orders.json (src/order-book.ts).
 *
 *   RPC_URL=<node> node --experimental-strip-types scripts/publish-orders.ts
 *     ORDERS_OUT  where to write it (default: the site's sapling-v6/orders.json)
 *     PRICING     the price file (default: the site's sapling-v6/pricing.json)
 *
 * Every order is judged by the rule the desk mints by; refunded orders are
 * taken out; refused payments are counted and listed here, not published one
 * by one. deploy.py runs this before every build, so the file is as fresh as
 * the site, and /plant judges anything newer itself.
 */
import fs from "node:fs";
import { Connection, PublicKey } from "@solana/web3.js";
import { rpcUrl } from "../src/endpoints.ts";
import { assertTreasuryAccount, detectNetwork, treasuryUsdcAccount } from "../src/treasury.ts";
import { readOrders, readPriceFile, reportRefused } from "../src/order-read.ts";
import { ORDERS_SCHEMA, parseOrdersFile, totals, type OrdersFile } from "../src/order-book.ts";

process.on("uncaughtException", (e: any) => {
  console.error(`\n✗ ${e?.message ?? e}`);
  process.exitCode = 1;
});

const RPC = rpcUrl();
const OUT = process.env.ORDERS_OUT ?? "../Sapling Network/sapling-v6/orders.json";
const NET = await detectNetwork(RPC);
const conn = new Connection(RPC, "confirmed");
const ata = treasuryUsdcAccount(NET);

const info: any = (await conn.getParsedAccountInfo(new PublicKey(ata))).value?.data;
assertTreasuryAccount(ata, info?.parsed?.info ? { mint: info.parsed.info.mint, owner: info.parsed.info.owner } : null, NET);

const book = await readOrders(conn, new PublicKey(ata), NET.usdcMint, readPriceFile());
const file: OrdersFile = {
  schema: ORDERS_SCHEMA,
  network: NET.name,
  treasury: ata,
  mint: NET.usdcMint,
  generatedAt: new Date().toISOString(),
  through: book.signatures[0]?.signature ?? null,
  orders: book.orders.map((o) => ({
    signature: o.signature, buyer: o.buyer,
    from: o.payment?.from ?? null, amount: o.payment ? o.payment.amount.toString() : null,
    trees: o.trees, unitCents: o.unitCents, at: o.at,
  })),
  refunded: book.refunded,
  refused: book.refused.length,
};
parseOrdersFile(JSON.parse(JSON.stringify(file))); // what is written must read back
fs.writeFileSync(OUT, JSON.stringify(file, null, 2) + "\n");

const t = totals(file.orders);
console.log(`✓ ${OUT}`);
console.log(`  ${NET.name}: ${t.orders} orders, ${t.trees} trees, $${(t.cents / 100).toFixed(2)}; ${file.refunded} refunded, ${file.refused} not counted`);
reportRefused(book.refused);
