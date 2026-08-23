import { test } from "node:test";
import assert from "node:assert/strict";
import { recordHash } from "../src/hash.ts";
import { SCHEMA_ID, type BatchRecord } from "../src/schema.ts";
import {
  buildAllCertificates, buildCertificate, certificateName, verifyCertificate,
} from "../src/certificate.ts";

const URI = "https://sapling.network/records/SAP-2026-001.json";

function batch(overrides: Partial<BatchRecord> = {}): BatchRecord {
  return {
    schema: SCHEMA_ID,
    batchId: "SAP-2026-001",
    treeCount: 100,
    species: "Pinus brutia",
    plantedAt: "2026-09-20",
    location: { lat: 36.8, lon: 30.7, precision: "site" },
    partners: [{ name: "Example Nursery", role: "planting" }],
    evidence: [{ type: "photo", sha256: "a".repeat(64), uri: "https://example.org/1.jpg" }],
    ...overrides,
  };
}

const attr = (c: { attributes: { trait_type: string; value: string }[] }, k: string) =>
  c.attributes.find((a) => a.trait_type === k)?.value;

test("a certificate carries the batch's canonical hash", () => {
  const b = batch();
  const c = buildCertificate(b, 1, URI);
  assert.equal(attr(c, "Record hash"), recordHash(b));
});

test("certificates are numbered from one and name themselves", () => {
  assert.equal(certificateName("SAP-2026-001", 7), "SAP-2026-001 · Tree 7");
  assert.equal(buildCertificate(batch(), 7, URI).name, "SAP-2026-001 · Tree 7");
});

test("tree zero and negative numbers are rejected", () => {
  assert.throws(() => buildCertificate(batch(), 0, URI), RangeError);
  assert.throws(() => buildCertificate(batch(), -1, URI), RangeError);
});

test("a tree number beyond the batch size is rejected", () => {
  assert.throws(() => buildCertificate(batch({ treeCount: 10 }), 11, URI), RangeError);
});

test("location precision travels with the coordinate", () => {
  const c = buildCertificate(batch(), 1, URI);
  assert.equal(attr(c, "Location"), "36.8, 30.7");
  assert.equal(attr(c, "Location precision"), "site");
});

test("the planting partner is named when there is one", () => {
  assert.equal(attr(buildCertificate(batch(), 1, URI), "Planted by"), "Example Nursery");
});

test("a self-documented planting simply has no partner attribute", () => {
  const c = buildCertificate(batch({ partners: [] }), 1, URI);
  assert.equal(attr(c, "Planted by"), undefined);
  assert.equal(attr(c, "Record hash"), recordHash(batch({ partners: [] })));
});

test("an invalid record cannot produce a certificate", () => {
  assert.throws(() => buildCertificate(batch({ evidence: [] }), 1, URI));
});

test("a missing record uri is rejected", () => {
  assert.throws(() => buildCertificate(batch(), 1, "   "), TypeError);
});

test("buildAllCertificates returns one per tree, in order", () => {
  const certs = buildAllCertificates(batch({ treeCount: 3 }), URI);
  assert.equal(certs.length, 3);
  assert.deepEqual(certs.map((c) => attr(c, "Tree")), ["1 of 3", "2 of 3", "3 of 3"]);
});

test("verification passes for a certificate and its own record", () => {
  const b = batch();
  assert.deepEqual(verifyCertificate(buildCertificate(b, 1, URI), b), { ok: true, problems: [] });
});

test("verification fails when the record has been edited after issuance", () => {
  const original = batch();
  const cert = buildCertificate(original, 1, URI);

  // The issuer quietly inflates the count after handing out certificates.
  const tampered = batch({ treeCount: 500 });
  const result = verifyCertificate(cert, tampered);

  assert.equal(result.ok, false);
  assert.match(result.problems.join("\n"), /record hash does not match/);
});

test("verification fails when the certificate belongs to another batch", () => {
  const cert = buildCertificate(batch(), 1, URI);
  const other = batch({ batchId: "SAP-2026-002" });

  const result = verifyCertificate(cert, other);
  assert.equal(result.ok, false);
  assert.match(result.problems.join("\n"), /batch id does not match/);
});

test("a certificate stripped of its hash fails verification", () => {
  const cert = buildCertificate(batch(), 1, URI);
  cert.attributes = cert.attributes.filter((a) => a.trait_type !== "Record hash");

  const result = verifyCertificate(cert, batch());
  assert.equal(result.ok, false);
  assert.match(result.problems.join("\n"), /carries no record hash/);
});
