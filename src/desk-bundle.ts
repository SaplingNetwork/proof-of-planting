/**
 * What the desk page (/ops) loads as window.SaplingOps: the same rules the
 * scripts use, bundled for the browser, so the desk never keeps its own copy.
 *
 *   npm run build:desk   writes ../Sapling Network/sapling-v6/ops/sapling-ops.js
 *
 * test/desk-bundle.test.ts rebuilds it and fails if the published file is
 * older than this source. Before that test it went stale: from 24 August to
 * 8 November 2026 the desk validated records against a schema seven changes old.
 */
export { SCHEMA_ID, validate } from "./schema.ts";
export { canonicalize } from "./canonical.ts";
export { allocate, outstandingByOrder, perBuyer } from "./allocation.ts";
export { judgeOrder, priceList, receivedBy } from "./order.ts";
export { orderPaymentIn, refundIn, refundedOrders } from "./refund.ts";
export { certificatesHeld, searchAll, isCertificate } from "./das.ts";
export { mintedByTrees, mintsIn, jsonRpc, MintHistoryError } from "./mint-history.ts";
export { certificateTrees, assertListedTree } from "./certificate-trees.ts";
