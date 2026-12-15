/**
 * What the public site pages (/receipt, later /plant) load as
 * window.SaplingOrder: the order rule the scripts and the desk apply, so a
 * page never says "funded" about a payment the desk would not count.
 *
 *   npm run build:desk   also writes ../Sapling Network/sapling-v6/order-rule.js
 *
 * The treasury accounts are written out rather than derived here: deriving
 * needs @solana/web3.js, far too heavy for a receipt page. test/desk-bundle.test.ts
 * checks them against the derivation in src/treasury.ts.
 */
export { judgeOrder, parseOrderMemo, priceList, receivedBy } from "./order.ts";
export { judgeTransaction, parseOrdersFile, totals, withNewer } from "./order-book.ts";

/** The treasury's USDC account on each network, where every order is paid. */
export const TREASURY_USDC = {
  mainnet: "GimUPQvYYNyecuExcqthKSqdNBrmTncS1ap2HCpGnS1s",
  devnet: "5kcti6RfrZzVZzVmS741KsXhZBX2MhZmfQo6nA2N3XHw",
} as const;
