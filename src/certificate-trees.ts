/**
 * Which Merkle trees hold Sapling Network certificates (K1, 16 Dec 2026).
 *
 * Counting used to look only at a certificate's name, so a stranger's
 * compressed NFT called "Tree 5" was one of ours. A name costs nothing to
 * copy; a place in one of our trees cannot be had without our key, because
 * every tree is created private (scripts/create-tree.ts: public: false). So
 * the list of trees is published in the repository (certificate-trees.json)
 * and is what decides.
 *
 * No Node imports: the desk bundles this file (src/desk-bundle.ts).
 */
import file from "../certificate-trees.json" with { type: "json" };

export interface CertificateTree { tree: string; authority: string; note?: string }
export type TreeNetwork = "devnet" | "mainnet";

const BASE58 = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;

/** Reads and checks the list; throws on anything malformed rather than counting against half a list. */
export function parseCertificateTrees(raw: unknown): Record<TreeNetwork, CertificateTree[]> {
  const f = raw as Record<string, unknown>;
  if (f?.schema !== "sapling/certificate-trees/v1") throw new Error("certificate-trees.json: unknown schema");
  const out = {} as Record<TreeNetwork, CertificateTree[]>;
  for (const net of ["devnet", "mainnet"] as const) {
    const list = f[net];
    if (!Array.isArray(list)) throw new Error(`certificate-trees.json: "${net}" is not a list`);
    const seen = new Set<string>();
    out[net] = list.map((t, i) => {
      const e = t as CertificateTree;
      if (!BASE58.test(String(e?.tree)) || !BASE58.test(String(e?.authority))) throw new Error(`certificate-trees.json: ${net}[${i}] needs a tree and an authority address`);
      if (seen.has(e.tree)) throw new Error(`certificate-trees.json: ${e.tree} is listed twice`);
      seen.add(e.tree);
      return { tree: e.tree, authority: e.authority, ...(e.note ? { note: String(e.note) } : {}) };
    });
  }
  return out;
}

export const CERTIFICATE_TREES = parseCertificateTrees(file);

/** The trees of one network. Anything other than "mainnet" is treated as devnet, which is where tests run. */
export function certificateTrees(network: string): CertificateTree[] {
  return CERTIFICATE_TREES[network === "mainnet" ? "mainnet" : "devnet"];
}

/** Stops a mint into a tree the counting would never look at: those certificates would be owed again. */
export function assertListedTree(network: string, tree: string): CertificateTree {
  const hit = certificateTrees(network).find((t) => t.tree === tree);
  if (!hit) {
    throw new Error(
      `the tree ${tree} is not in certificate-trees.json for ${network === "mainnet" ? "mainnet" : "devnet"}. ` +
      `Certificates minted there would not be counted, and would be owed and minted again. Add it to the list first.`,
    );
  }
  return hit;
}
