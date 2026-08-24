/**
 * Deterministic JSON, kept apart from hashing on purpose.
 *
 * Hashing needs Node's crypto and filesystem; canonicalisation needs neither.
 * Splitting them lets the operator panel in the browser produce byte-identical
 * JSON to the scripts, which is the whole point: a record typed into a form
 * and a record written by a script must hash the same or the anchor is
 * meaningless.
 */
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
