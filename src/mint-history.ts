/**
 * How many certificates our trees have minted to each wallet, read from the
 * trees' own transaction history (K1, 16 Dec 2026).
 *
 * WHY NOT "HELD"
 * --------------
 * Every minting path used to work out what was owed as
 *
 *     owed = trees paid for  -  certificates the buyer holds now
 *
 * and "holds now" is the wrong brake three ways:
 *   - a buyer who gave a certificate away holds one fewer, and was minted it again;
 *   - the DAS index lags a fresh mint by seconds to minutes, and a second run in
 *     that window minted the whole batch twice;
 *   - "holds" counted anything named "Tree N", ours or not.
 * What a buyer has been given does not change when they move it, and the
 * chain records it the moment it happens. So:
 *
 *     owed = trees paid for  -  certificates our trees minted to them
 *
 * read from every mint instruction in the history of every tree in
 * certificate-trees.json.
 *
 * WHY IT CHECKS ITSELF
 * --------------------
 * Bubblegum keeps a counter of mints in each tree's config account. The mints
 * found in the history must add up to that counter exactly; if they do not, a
 * page was missed or a mint came in a form this file does not decode, and the
 * run stops instead of under-counting (an under-count is a double mint).
 *
 * No Node imports: the desk bundles this file (src/desk-bundle.ts).
 */

export class MintHistoryError extends Error {}

/** One JSON-RPC call; throws on anything that is not a result. */
export type Rpc = (method: string, params: unknown[]) => Promise<any>;

export const BUBBLEGUM = "BGUMAp9Gq7iTEuizy4pqaxsTyUCBK68MDfK752saRPUY";
const COMPRESSION_PROGRAMS = new Set([
  "cmtDvXumGCrqC1Age74AVPhSRVXJMd8PJS91L8KbNCK", // spl-account-compression
  "mcmt6YrQEMKw8Mw43FmpRLmf7BqRnFMKmAcbxE3xkAW", // mpl-account-compression
]);
const TREE_CONFIG = [122, 245, 175, 248, 171, 34, 0, 207];

/** Bubblegum's mint instructions: discriminator, and where the leaf owner and the tree sit in the accounts. */
const MINTS = [
  { name: "mintV1", disc: [145, 98, 192, 118, 184, 147, 118, 104], owner: 1, tree: 3 },
  { name: "mintToCollectionV1", disc: [153, 18, 178, 47, 197, 158, 86, 15], owner: 1, tree: 3 },
  { name: "mintV2", disc: [120, 121, 23, 146, 173, 110, 199, 205], owner: 4, tree: 6 },
];

const B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
function base58Decode(s: string): Uint8Array {
  let n = 0n;
  for (const c of s) {
    const v = B58.indexOf(c);
    if (v < 0) throw new MintHistoryError(`not base58: ${s.slice(0, 12)}…`);
    n = n * 58n + BigInt(v);
  }
  const out: number[] = [];
  while (n > 0n) { out.unshift(Number(n & 255n)); n >>= 8n; }
  for (const c of s) { if (c !== "1") break; out.unshift(0); }
  return Uint8Array.from(out);
}
function base58Encode(bytes: Uint8Array): string {
  let n = 0n, s = "";
  for (const b of bytes) n = n * 256n + BigInt(b);
  while (n > 0n) { s = B58[Number(n % 58n)] + s; n /= 58n; }
  for (const b of bytes) { if (b !== 0) break; s = "1" + s; }
  return s;
}
function base64Decode(s: string): Uint8Array {
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
}

interface RawIx { programIdIndex: number; accounts: number[]; data: string }

/**
 * The leaf owners this transaction minted into `tree`, one entry per certificate.
 * `tx` is getTransaction's answer with encoding "json". A failed transaction minted nothing.
 */
export function mintsIn(tx: any, tree: string): string[] {
  if (!tx?.meta || !tx?.transaction?.message) throw new MintHistoryError("a transaction came back without its message or status");
  if (tx.meta.err) return [];
  const keys: string[] = [
    ...tx.transaction.message.accountKeys,
    ...(tx.meta.loadedAddresses?.writable ?? []),
    ...(tx.meta.loadedAddresses?.readonly ?? []),
  ];
  const ixs: RawIx[] = [
    ...tx.transaction.message.instructions,
    ...(tx.meta.innerInstructions ?? []).flatMap((i: { instructions: RawIx[] }) => i.instructions),
  ];
  const owners: string[] = [];
  for (const ix of ixs) {
    if (keys[ix.programIdIndex] !== BUBBLEGUM) continue;
    const data = base58Decode(ix.data);
    const kind = MINTS.find((m) => m.disc.every((b, i) => data[i] === b));
    if (!kind) continue;
    if (keys[ix.accounts[kind.tree]] !== tree) continue;
    const owner = keys[ix.accounts[kind.owner]];
    if (!owner) throw new MintHistoryError(`a ${kind.name} into ${tree} names no leaf owner`);
    owners.push(owner);
  }
  return owners;
}

/** The tree's Bubblegum config: who may mint, and how many it has minted. */
export async function treeConfig(rpc: Rpc, tree: string): Promise<{ creator: string; delegate: string; numMinted: number }> {
  const t = await rpc("getAccountInfo", [tree, { encoding: "base64", commitment: "confirmed" }]);
  if (!t?.value) throw new MintHistoryError(`the tree ${tree} does not exist on this network`);
  if (!COMPRESSION_PROGRAMS.has(t.value.owner)) throw new MintHistoryError(`${tree} is not a Merkle tree (owner ${t.value.owner})`);
  const header = base64Decode(t.value.data[0]);
  // account type (1 = tree), header version, max buffer size u32, max depth u32, then the authority.
  if (header[0] !== 1) throw new MintHistoryError(`${tree} is not an initialised Merkle tree`);
  const authority = base58Encode(header.subarray(10, 42));

  const c = await rpc("getAccountInfo", [authority, { encoding: "base64", commitment: "confirmed" }]);
  if (!c?.value || c.value.owner !== BUBBLEGUM) throw new MintHistoryError(`${tree} is not a Bubblegum tree: its authority ${authority} is not a Bubblegum config`);
  const d = base64Decode(c.value.data[0]);
  if (!TREE_CONFIG.every((b, i) => d[i] === b)) throw new MintHistoryError(`${tree}: its config is not a Bubblegum V1 tree config`);
  const numMinted = Number(new DataView(d.buffer, d.byteOffset).getBigUint64(80, true));
  return { creator: base58Encode(d.subarray(8, 40)), delegate: base58Encode(d.subarray(40, 72)), numMinted };
}

/** Every successful signature in the tree's history, newest first, all pages. */
async function signaturesOf(rpc: Rpc, tree: string): Promise<string[]> {
  const out: string[] = [];
  let before: string | undefined;
  for (let page = 0; page < 1000; page++) {
    const batch = await rpc("getSignaturesForAddress", [tree, { limit: 1000, commitment: "confirmed", ...(before ? { before } : {}) }]);
    if (!Array.isArray(batch)) throw new MintHistoryError(`the history of ${tree} did not come back as a list`);
    for (const s of batch) if (!s.err) out.push(s.signature);
    if (batch.length < 1000) return out;
    before = batch[batch.length - 1].signature;
  }
  throw new MintHistoryError(`more than a million transactions on ${tree}; stopping rather than guessing`);
}

/**
 * Certificates minted to each wallet by these trees, checked against each tree's own counter.
 * Throws MintHistoryError rather than ever answering with a count it could not confirm.
 */
export async function mintedByTrees(rpc: Rpc, trees: readonly string[], progress?: (text: string) => void): Promise<{ byOwner: Map<string, number>; perTree: { tree: string; minted: number }[] }> {
  const byOwner = new Map<string, number>();
  const perTree: { tree: string; minted: number }[] = [];
  for (const tree of trees) {
    const first = await treeConfig(rpc, tree);
    const sigs = await signaturesOf(rpc, tree);
    let minted = 0;
    for (let i = 0; i < sigs.length; i += 8) {
      progress?.(`Reading the certificate tree ${tree.slice(0, 4)}…: ${Math.min(i + 8, sigs.length)} of ${sigs.length}`);
      const txs = await Promise.all(sigs.slice(i, i + 8).map((s) =>
        rpc("getTransaction", [s, { encoding: "json", maxSupportedTransactionVersion: 0, commitment: "confirmed" }])));
      txs.forEach((tx, k) => {
        if (!tx) throw new MintHistoryError(`transaction ${sigs[i + k]} is in the history of ${tree} but could not be read; run again`);
        for (const owner of mintsIn(tx, tree)) { byOwner.set(owner, (byOwner.get(owner) ?? 0) + 1); minted++; }
      });
    }
    const last = await treeConfig(rpc, tree);
    if (first.numMinted !== last.numMinted) throw new MintHistoryError(`a certificate was minted into ${tree} while it was being read; run again`);
    if (minted !== last.numMinted) {
      throw new MintHistoryError(`the history of ${tree} shows ${minted} certificate mint(s) but the tree has minted ${last.numMinted}; refusing to count from a history that does not add up`);
    }
    perTree.push({ tree, minted });
  }
  return { byOwner, perTree };
}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** A JSON-RPC caller over fetch that turns every failure into a MintHistoryError. */
export function jsonRpc(url: string, fetchFn: FetchLike = (u, i) => fetch(u, i) as unknown as ReturnType<FetchLike>): Rpc {
  let id = 0;
  return async (method, params) => {
    let res;
    try {
      res = await fetchFn(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) });
    } catch (e) {
      throw new MintHistoryError(`the RPC node could not be reached (${(e as Error)?.message ?? e})`);
    }
    if (!res.ok) throw new MintHistoryError(`the RPC node answered HTTP ${res.status} to ${method}`);
    let j: { error?: { message?: string }; result?: unknown };
    try { j = (await res.json()) as typeof j; } catch { throw new MintHistoryError(`the RPC node did not answer ${method} with JSON`); }
    if (j?.error) throw new MintHistoryError(`the RPC node refused ${method}: ${j.error.message ?? JSON.stringify(j.error)}`);
    if (!("result" in (j ?? {}))) throw new MintHistoryError(`the RPC node answered ${method} without a result`);
    return j.result;
  };
}
