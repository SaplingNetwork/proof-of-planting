import { test } from "node:test";
import assert from "node:assert/strict";
import { recordHash } from "../src/hash.ts";
import { SCHEMA_ID, type BatchRecord } from "../src/schema.ts";
import type { Purchase } from "../src/certificate.ts";
import {
  buildTokenMetadata, metadataFilename, metadataUri, recordUri,
} from "../src/metadata.ts";

const BUY: Purchase = { usd: 1.75, sapnPriceUsd: 0.01, reference: "Section 7 sale price ($0.01)" };

function batch(overrides: Partial<BatchRecord> = {}): BatchRecord {
  return {
    schema: SCHEMA_ID,
    batchId: "SAP-2026-001",
    treeCount: 100,
    species: "Pinus brutia",
    plantedAt: "2026-09-20",
    location: { lat: 36.8, lon: 30.7, precision: "site" },
    partners: [{ name: "Example Nursery", role: "planting" }],
    evidence: [
      { type: "photo", sha256: "a".repeat(64), uri: "https://example.org/planting.jpg" },
      { type: "certificate", sha256: "b".repeat(64), uri: "https://example.org/cert.pdf" },
    ],
    ...overrides,
  };
}

const attr = (m: { attributes: { trait_type: string; value: string }[] }, k: string) =>
  m.attributes.find((a) => a.trait_type === k)?.value;

test("the filename is keyed by batch and price, in whole cents", () => {
  assert.equal(metadataFilename("SAP-2026-001", 1.75), "SAP-2026-001-p175.json");
  assert.equal(metadataFilename("SAP-2026-001", 2), "SAP-2026-001-p200.json");
});

test("two buyers at the same price share one file", () => {
  assert.equal(metadataFilename("B", 1.75), metadataFilename("B", 1.75));
});

test("two buyers at different prices do not", () => {
  assert.notEqual(metadataFilename("B", 1.75), metadataFilename("B", 2.0));
});

test("a fractional cent cannot collide two different prices into one file", () => {
  assert.notEqual(metadataFilename("B", 1.75), metadataFilename("B", 1.76));
});

test("the token URI and the record URI are different documents", () => {
  const t = metadataUri("SAP-2026-001", 1.75);
  const r = recordUri("SAP-2026-001");
  assert.notEqual(t, r);
  assert.match(t, /\/certificates\//);
  assert.match(r, /\/records\//);
});

test("the certificate's picture is the planting photograph from the evidence", () => {
  const m = buildTokenMetadata(batch(), BUY);
  assert.equal(m.image, "https://example.org/planting.jpg");
  assert.deepEqual(m.properties.files, [
    { uri: "https://example.org/planting.jpg", type: "image/jpeg" },
  ]);
});

test("a batch whose only evidence is a certificate still produces valid metadata", () => {
  const noPhoto = batch({
    evidence: [
      { type: "photo", sha256: "a".repeat(64), uri: "https://example.org/p.jpg" },
    ],
  });
  const m = buildTokenMetadata(noPhoto, BUY);
  assert.equal(m.image, "https://example.org/p.jpg");
});

test("the record hash travels into the metadata a wallet shows", () => {
  const b = batch();
  assert.equal(attr(buildTokenMetadata(b, BUY), "Record hash"), recordHash(b));
});

test("the price and its basis are both present", () => {
  const m = buildTokenMetadata(batch(), BUY);
  assert.equal(attr(m, "Paid (USD)"), "1.75");
  assert.equal(attr(m, "SAPN equivalent"), "175");
  assert.equal(attr(m, "Reference price"), "Section 7 sale price ($0.01)");
});

test("location precision is stated, so a site coordinate is not read as a tree's own", () => {
  assert.equal(attr(buildTokenMetadata(batch(), BUY), "Location precision"), "site");
});

test("the description says plainly that this is not a carbon credit", () => {
  assert.match(buildTokenMetadata(batch(), BUY).description, /not a carbon credit/);
});

test("external_url points at a page that exists", () => {
  /* It pointed at /verify, which has not been built. A certificate whose
     "check this" link returns 404 is worse than one with no link at all. */
  const m = buildTokenMetadata(batch(), BUY);
  assert.match(m.external_url, /\/plant\/\?batch=SAP-2026-001/);
  assert.doesNotMatch(m.external_url, /\/verify\//);
});

test("an invalid record produces no metadata at all", () => {
  assert.throws(() => buildTokenMetadata(batch({ evidence: [] }), BUY));
});
