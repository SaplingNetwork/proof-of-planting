/**
 * Writing a batch's hash onto Solana, and reading it back.
 *
 * WHY THIS EXISTS
 * ---------------
 * The whitepaper says a batch record is "anchored on-chain" in six places, and
 * until now that was true only transitively: the certificate's compressed NFT
 * committed to a metadata URI, the metadata at that URI stated the record hash,
 * and the record hashed to it. Three hops, and the middle one holds only for
 * certificates minted against Arweave — the older ones point at a rented domain,
 * where the chain breaks.
 *
 * A memo costs about five thousand lamports and removes all of that. The hash
 * goes into a Solana transaction directly, so "anchored on Solana" means what a
 * reader assumes it means, and verification becomes one comparison: read the
 * memo, re-derive the hash from the published record, see whether they match.
 *
 * ONE FORMAT, ONE PLACE
 * ---------------------
 * The writer and the reader are different programs — anchor-batch writes,
 * verify-record and the /verify page read. If each carried its own idea of the
 * format they would drift and the failure would be silent: a verifier that
 * simply never finds the anchor looks the same as a batch that was never
 * anchored. So the format lives here and everything imports it.
 */
import { recordHash } from "./hash.ts";
import type { BatchRecord } from "./schema.ts";

/** Solana's SPL Memo program. */
export const MEMO_PROGRAM_ID = "MemoSq4gqABAXKb96qnH8TysNcWxMyWCqXgDLGmfcHr";

/** Version tag. A v2 would be a new tag, so old anchors keep parsing. */
export const ANCHOR_TAG = "sapling:anchor:v1";

export interface Anchor {
  batchId: string;
  /** Lowercase hex sha256 of the canonical record. */
  hash: string;
}

/** The exact bytes to put in the memo. */
export function anchorMemo(record: BatchRecord): string {
  return `${ANCHOR_TAG} batch=${record.batchId} hash=${recordHash(record)}`;
}

/* Anchored to the start so a memo that merely quotes an anchor inside a longer
   note is not mistaken for one.

   Written as a literal, not built from a string: the first version composed the
   pattern with new RegExp("...\s+batch=..."), where \s inside a JavaScript
   string is just the letter s. The pattern read "v1s+batch=" and matched
   nothing — including memos this same file had just produced. A literal has no
   escaping layer to get wrong. The tag is spelled out here, so a test checks it
   against ANCHOR_TAG rather than trusting the two to stay in step. */
const RE = /^sapling:anchor:v1\s+batch=([A-Za-z0-9._:-]+)\s+hash=([0-9a-f]{64})\s*$/;

/**
 * Read an anchor out of memo text, or null if this memo is not one.
 *
 * Returns null rather than throwing: a wallet's transaction history is full of
 * memos that have nothing to do with us, and the caller is scanning.
 */
export function parseAnchorMemo(text: string): Anchor | null {
  const m = RE.exec(text.trim());
  return m ? { batchId: m[1], hash: m[2] } : null;
}

/**
 * Does this anchor match this record?
 *
 * Both halves are checked. A hash that matches while the batch id does not
 * means the anchor belongs to a different batch that happens to have identical
 * content, which is not a match anyone should accept.
 */
export function anchorMatches(anchor: Anchor, record: BatchRecord): boolean {
  return anchor.batchId === record.batchId && anchor.hash === recordHash(record);
}
