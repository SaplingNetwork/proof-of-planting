/**
 * Put a file on Arweave and remember where it went.
 *
 * A cNFT's URI is fixed at mint. Until now it pointed at
 * https://sapling.network/certificates/... — a domain rented by the year. One
 * missed renewal and every certificate ever issued shows nothing, and whoever
 * picks up the domain decides what they show instead. Section 9.2 of the
 * whitepaper makes exactly this argument about evidence photographs; the
 * metadata the certificate itself points at had the same problem one level up.
 *
 * Uploading the same bytes twice produces two different transaction ids, and a
 * second id is worse than useless: certificates already minted point at the
 * first one. So every upload is recorded in a manifest with the hash of what
 * was uploaded, and an unchanged file is never sent again.
 */
import fs from "node:fs";
import path from "node:path";
import { sha256 } from "./hash.ts";

export interface ArweaveEntry {
  /** https://arweave.net/<txid> */
  url: string;
  /** sha256 of the bytes that were uploaded, so we can tell if they changed. */
  sha256: string;
  /** ISO date, for the operator rather than the code. */
  uploadedAt: string;
}

export type Manifest = Record<string, ArweaveEntry>;

/** Where the manifest lives, alongside the files it describes. */
export function manifestPath(certsDir: string): string {
  return path.join(certsDir, "arweave.json");
}

export function readManifest(certsDir: string): Manifest {
  const p = manifestPath(certsDir);
  if (!fs.existsSync(p)) return {};
  try {
    return JSON.parse(fs.readFileSync(p, "utf8")) as Manifest;
  } catch {
    /* A corrupt manifest must not look like an empty one: an empty manifest
       means "nothing uploaded yet" and would trigger a fresh upload of files
       that are already permanent, handing out new URIs for old certificates. */
    throw new Error(`${p} exists but cannot be parsed — restore it, do not delete it`);
  }
}

export function writeManifest(certsDir: string, m: Manifest): void {
  fs.writeFileSync(manifestPath(certsDir), JSON.stringify(m, null, 2) + "\n");
}

/**
 * Has this exact content already been uploaded?
 *
 * Compares the hash rather than the name, so an edited file is treated as new
 * and an unchanged one is left alone even if it was rewritten on disk.
 */
export function alreadyUploaded(m: Manifest, name: string, bytes: Uint8Array): ArweaveEntry | null {
  const e = m[name];
  if (!e) return null;
  return e.sha256 === sha256(bytes) ? e : null;
}

export interface UploadDeps {
  /** Path to the Solana key that pays for storage. */
  keyPath: string;
  log?: (line: string) => void;
}

/**
 * Upload bytes and return the entry to record.
 *
 * Returns null when there is no key: callers decide whether that is
 * acceptable. On devnet it is — the site copy still resolves. Before a mainnet
 * mint it is not, and fulfill-orders refuses.
 */
export async function upload(
  bytes: Uint8Array,
  contentType: string,
  tags: Record<string, string>,
  deps: UploadDeps,
): Promise<ArweaveEntry | null> {
  const log = deps.log ?? (() => {});
  if (!fs.existsSync(deps.keyPath)) {
    log(`no ${deps.keyPath} — skipping Arweave`);
    return null;
  }

  const { TurboFactory } = await import("@ardrive/turbo-sdk");
  const bs58 = (await import("bs58")).default;
  const secret = Uint8Array.from(JSON.parse(fs.readFileSync(deps.keyPath, "utf8")));
  const turbo = TurboFactory.authenticated({ privateKey: bs58.encode(secret), token: "solana" });

  const digest = sha256(bytes);
  const tmp = path.join(process.cwd(), `.upload-${digest.slice(0, 12)}.tmp`);
  fs.writeFileSync(tmp, bytes);
  try {
    const res = await turbo.uploadFile({
      file: tmp,
      dataItemOpts: {
        tags: [
          { name: "Content-Type", value: contentType },
          { name: "App-Name", value: "Sapling Network" },
          ...Object.entries(tags).map(([name, value]) => ({ name, value })),
        ],
      },
    });
    log(`arweave ${res.id}`);
    return { url: `https://arweave.net/${res.id}`, sha256: digest, uploadedAt: new Date().toISOString() };
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}
