import { test } from "node:test";
import assert from "node:assert/strict";
import { assertValid, SCHEMA_ID, validate, ValidationError, type BatchRecord } from "../src/schema.ts";

const PHOTO_HASH = "a".repeat(64);

function goodRecord(): BatchRecord {
  return {
    schema: SCHEMA_ID,
    batchId: "SAP-2026-001",
    treeCount: 100,
    species: "Pinus brutia",
    plantedAt: "2026-09-20",
    location: { lat: 36.8, lon: 30.7, precision: "site" },
    partners: [{ name: "Example Nursery", role: "planting" }],
    evidence: [{ type: "photo", sha256: PHOTO_HASH, uri: "https://example.org/1.jpg" }],
  };
}

test("a complete record validates", () => {
  assert.deepEqual(validate(goodRecord()), []);
});

test("a record with no evidence is rejected", () => {
  const r = { ...goodRecord(), evidence: [] };
  assert.match(validate(r).join("\n"), /evidence must be a non-empty array/);
});

test("evidence without a photo is rejected", () => {
  const r = {
    ...goodRecord(),
    evidence: [{ type: "certificate" as const, sha256: PHOTO_HASH, uri: "https://example.org/c.pdf" }],
  };
  assert.match(validate(r).join("\n"), /at least one photo/);
});

test("a malformed evidence hash is rejected", () => {
  const r = goodRecord();
  r.evidence[0].sha256 = "NOTAHASH";
  assert.match(validate(r).join("\n"), /64 lowercase hex/);
});

test("uppercase hex is rejected, so hashes compare byte for byte", () => {
  const r = goodRecord();
  r.evidence[0].sha256 = "A".repeat(64);
  assert.match(validate(r).join("\n"), /64 lowercase hex/);
});

test("out-of-range coordinates are rejected", () => {
  const r = goodRecord();
  r.location.lat = 91;
  assert.match(validate(r).join("\n"), /lat must be a number between -90 and 90/);
});

test("a date-shaped string that is not a real date is rejected", () => {
  const r = { ...goodRecord(), plantedAt: "2026-13-45" };
  assert.match(validate(r).join("\n"), /not a real date/);
});

test("a non-positive tree count is rejected", () => {
  assert.match(validate({ ...goodRecord(), treeCount: 0 }).join("\n"), /positive integer/);
});

test("every problem is reported, not just the first", () => {
  const problems = validate({ schema: SCHEMA_ID });
  assert.ok(problems.length > 4, `expected several problems, got ${problems.length}`);
});

test("assertValid throws ValidationError carrying the problem list", () => {
  try {
    assertValid({ schema: SCHEMA_ID });
    assert.fail("should have thrown");
  } catch (err) {
    assert.ok(err instanceof ValidationError);
    assert.ok(err.problems.length > 0);
  }
});

test("an empty partner list is allowed, for self-documented plantings", () => {
  assert.deepEqual(validate({ ...goodRecord(), partners: [] }), []);
});
