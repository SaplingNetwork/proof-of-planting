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
 * Deterministic JSON serialisation.
 *
 * Object keys are emitted in sorted order, arrays keep their order (order is
 * meaningful there), and there is no insignificant whitespace. The result is
 * the exact byte string that gets hashed and anchored, so anyone re-deriving
 * the hash from the same record must produce the same bytes.
 *
 * Deliberately narrow: `undefined`, functions, symbols and non-finite numbers
 * are rejected rather than silently coerced, because a record that hashes
 * differently depending on how it was built is worse than one that fails loudly.
 */
export function canonicalize(value: unknown): string {
  return serialise(value, new WeakSet());
}

function serialise(value: unknown, seen: WeakSet<object>): string {
  if (value === null) return "null";

  switch (typeof value) {
    case "boolean":
      return value ? "true" : "false";

    case "number":
      if (!Number.isFinite(value)) {
        throw new TypeError(`cannot canonicalize non-finite number: ${value}`);
      }
      // JSON.stringify already gives the shortest round-tripping form.
      return JSON.stringify(value);

    case "string":
      return JSON.stringify(value);

    case "object": {
      const obj = value as object;
      if (seen.has(obj)) throw new TypeError("cannot canonicalize a cycle");
      seen.add(obj);

      let out: string;
      if (Array.isArray(obj)) {
        out = "[" + obj.map((v) => serialise(v, seen)).join(",") + "]";
      } else {
        const keys = Object.keys(obj as Record<string, unknown>).sort();
        const parts: string[] = [];
        for (const k of keys) {
          const v = (obj as Record<string, unknown>)[k];
          if (v === undefined) continue; // matches JSON.stringify's omission
          parts.push(JSON.stringify(k) + ":" + serialise(v, seen));
        }
        out = "{" + parts.join(",") + "}";
      }

      seen.delete(obj);
      return out;
    }

    default:
      throw new TypeError(`cannot canonicalize ${typeof value}`);
  }
}

/**
 * The hash that goes on-chain for a batch record.
 *
 * Anchors the canonical form, so the published JSON can be reformatted or
 * re-ordered without breaking verification — but not altered.
 */
export function recordHash(record: unknown): string {
  return sha256(canonicalize(record));
}
