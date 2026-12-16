/**
 * Writing a new tree into certificate-trees.json, the moment it is created.
 * Node only; the reader (src/certificate-trees.ts) stays bundle-safe.
 *
 * A tree left off the list is a tree whose certificates nobody counts, and the
 * minting scripts refuse to mint into it. So creating one and listing it are
 * one step. The change is to a file in the repository: commit it, and publish
 * it, like any other record.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseCertificateTrees } from "./certificate-trees.ts";

export const TREES_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "certificate-trees.json");

export function addCertificateTree(network: string, tree: string, authority: string, note: string, file = TREES_FILE): void {
  const raw = JSON.parse(fs.readFileSync(file, "utf8"));
  parseCertificateTrees(raw);
  const net = network === "mainnet" ? "mainnet" : "devnet";
  if (raw[net].some((t: { tree: string }) => t.tree === tree)) return;
  raw[net].push({ tree, authority, note });
  parseCertificateTrees(raw);
  fs.writeFileSync(file, JSON.stringify(raw, null, 2) + "\n");
}
