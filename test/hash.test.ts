import { test } from "node:test";
import assert from "node:assert/strict";
import { canonicalize, recordHash, sha256 } from "../src/hash.ts";

test("sha256 matches the known digest for an empty input", () => {
  assert.equal(
    sha256(""),
    "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
  );
});

test("key order does not change the record hash", () => {
  const a = { batchId: "SAP-2026-001", treeCount: 100, species: "Pinus brutia" };
  const b = { species: "Pinus brutia", batchId: "SAP-2026-001", treeCount: 100 };

  assert.equal(canonicalize(a), canonicalize(b));
  assert.equal(recordHash(a), recordHash(b));
});

test("whitespace and formatting do not change the record hash", () => {
  const original = { a: 1, nested: { z: true, y: null } };
  const roundTripped = JSON.parse(JSON.stringify(original, null, 4));

  assert.equal(recordHash(original), recordHash(roundTripped));
});

test("array order is preserved, because order is meaningful there", () => {
  assert.notEqual(canonicalize([1, 2]), canonicalize([2, 1]));
});

test("changing any value changes the hash", () => {
  const base = { batchId: "SAP-2026-001", treeCount: 100 };
  const tampered = { batchId: "SAP-2026-001", treeCount: 101 };

  assert.notEqual(recordHash(base), recordHash(tampered));
});

test("undefined members are omitted, matching JSON.stringify", () => {
  assert.equal(canonicalize({ a: 1, b: undefined }), canonicalize({ a: 1 }));
});

test("non-finite numbers are rejected rather than coerced to null", () => {
  assert.throws(() => canonicalize({ lat: Number.NaN }), TypeError);
  assert.throws(() => canonicalize({ lat: Number.POSITIVE_INFINITY }), TypeError);
});

test("cycles are rejected instead of hanging", () => {
  const cyclic: Record<string, unknown> = { a: 1 };
  cyclic.self = cyclic;

  assert.throws(() => canonicalize(cyclic), TypeError);
});

test("canonical form has no insignificant whitespace", () => {
  assert.equal(canonicalize({ b: 2, a: 1 }), '{"a":1,"b":2}');
});
