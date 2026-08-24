/**
 * Hashing for planting evidence.
 *
 * Two things get hashed, and they need different treatment:
 *
 *   - Evidence FILES (photos, certificates) are bytes. Straightforward sha256.
 *   - The batch RECORD is JSON, and JSON has no canonical byte form —
 *     `{"a":1,"b":2}` and `{"b":2,"a":1}` carry the same meaning but hash
 *     differently. Anchoring a hash that depends on key order would mean a
 *     record could fail verification without anyone tampering with it, so the
 *     record is serialised deterministically first.
 */
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { canonicalize } from "./canonical.ts";

/** Lowercase hex sha256 of a byte buffer. */
export function sha256(data: Uint8Array | string): string {
  return createHash("sha256").update(data).digest("hex");
}

/**
 * sha256 of a file, streamed.
 *
 * Streaming rather than readFile because planting photographs are routinely
 * 5-15 MB and a batch can carry dozens of them.
 */
export function sha256File(path: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const h = createHash("sha256");
    createReadStream(path)
      .on("data", (chunk) => h.update(chunk))
      .on("error", reject)
      .on("end", () => resolve(h.digest("hex")));
  });
}

/**
 * The hash that goes on-chain for a batch record.
 *
 * Anchors the canonical form, so the published JSON can be reformatted or
 * re-ordered without breaking verification — but not altered.
 */
export { canonicalize } from "./canonical.ts";

export function recordHash(record: unknown): string {
  return sha256(canonicalize(record));
}
