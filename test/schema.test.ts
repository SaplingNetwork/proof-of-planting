import { test } from "node:test";
import assert from "node:assert/strict";
import { assertValid, evidenceTier, SCHEMA_ID, validate, ValidationError, type BatchRecord } from "../src/schema.ts";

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

test("evidence without a photo is accepted but graded lower", () => {
  /* Bu kural gevsetildi ve sebebi kayitli: ortak dikimlerinin cogunda
     fotograf URETILEMEZ -- agaclarimiz baskasinin dikiminin payi ve o payin
     fotografi yok. Reddetmek standardi yukseltmiyordu, o partileri
     yayimlanamaz kiliyordu; yayimlanamaz olan gizlenmis olur.

     Yerine gecen sey kademe: kayit gecerli, ama witnessed olamiyor. */
  const r = {
    ...goodRecord(),
    evidence: [{ type: "certificate" as const, sha256: PHOTO_HASH, uri: "https://example.org/c.pdf" }],
  };
  assert.deepEqual(validate(r), []);
  assert.equal(evidenceTier(r), "documented");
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

test("a planting cannot be verified by whoever carried it out", () => {
  /* One party agreeing with itself is not proof — it is the failure
     Section 2.1 criticises the voluntary carbon market for. */
  const r = { ...goodRecord(), partners: [
      { name: "Example Nursery", role: "planting" },
      { name: "Example Nursery", role: "verification" },
    ] };
  assert.throws(() => assertValid(r), /both planter and verifier/);
});

test("the same-party check ignores case and surrounding space", () => {
  const r = { ...goodRecord(), partners: [
      { name: "Example Nursery", role: "planting" },
      { name: "  example nursery  ", role: "verification" },
    ] };
  assert.throws(() => assertValid(r), /both planter and verifier/);
});

test("an independent verifier is accepted", () => {
  const r = { ...goodRecord(), partners: [
      { name: "Example Nursery", role: "planting" },
      { name: "Independent Forestry Co-op", role: "verification" },
    ] };
  assert.doesNotThrow(() => assertValid(r));
});

test("a record with no verifier named is still valid — silence is not a false claim", () => {
  /* Self-planted batches are allowed to say nobody independent checked.
     What is forbidden is claiming a verification we performed on ourselves. */
  const r = { ...goodRecord(), partners: [{ name: "Sapling Network", role: "planting" as const }] };
  assert.doesNotThrow(() => assertValid(r));
});

test("one organisation may both fund and plant — only verification is conflicted", () => {
  const r = { ...goodRecord(), partners: [
      { name: "Example Nursery", role: "planting" },
      { name: "Example Nursery", role: "funding" },
    ] };
  assert.doesNotThrow(() => assertValid(r));
});

test("batchId: only what the anchor memo can carry, and never a path", () => {
  for (const id of ["SAP-2026-08-25", "DEVNET-DEMO-001", "SAP-SPON-2026-09-05", "a.b_c:d-1"]) {
    assert.deepEqual(validate({ ...goodRecord(), batchId: id }).filter((p) => p.startsWith("batchId")), [], id);
  }
  for (const id of ["../evil", "a/b", "a\\b", ".hidden", "with space", "x".repeat(65), "ağaç"]) {
    assert.ok(validate({ ...goodRecord(), batchId: id }).some((p) => p.startsWith("batchId")), id + " should be refused");
  }
});
