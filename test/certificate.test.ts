import { test } from "node:test";
import assert from "node:assert/strict";
import { recordHash } from "../src/hash.ts";
import { SCHEMA_ID, type BatchRecord } from "../src/schema.ts";
import {
  buildAllCertificates, buildCertificate, certificateName, verifyCertificate,
  yieldCapPerYear, type Purchase,
} from "../src/certificate.ts";

const URI = "https://sapling.network/records/SAP-2026-001.json";

/** $1.75 a tree, valued against the Section 7 sale price. */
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
    evidence: [{ type: "photo", sha256: "a".repeat(64), uri: "https://example.org/1.jpg" }],
    ...overrides,
  };
}

const attr = (c: { attributes: { trait_type: string; value: string }[] }, k: string) =>
  c.attributes.find((a) => a.trait_type === k)?.value;

test("a certificate carries the batch's canonical hash", () => {
  const b = batch();
  const c = buildCertificate(b, 1, URI, BUY);
  assert.equal(attr(c, "Record hash"), recordHash(b));
});

test("certificates are numbered from one and name themselves", () => {
  assert.equal(certificateName("SAP-2026-001", 7), "SAP-2026-001 · Tree 7");
  assert.equal(buildCertificate(batch(), 7, URI, BUY).name, "SAP-2026-001 · Tree 7");
});

test("tree zero and negative numbers are rejected", () => {
  assert.throws(() => buildCertificate(batch(), 0, URI, BUY), RangeError);
  assert.throws(() => buildCertificate(batch(), -1, URI, BUY), RangeError);
});

test("a tree number beyond the batch size is rejected", () => {
  assert.throws(() => buildCertificate(batch({ treeCount: 10 }), 11, URI, BUY), RangeError);
});

test("location precision travels with the coordinate", () => {
  const c = buildCertificate(batch(), 1, URI, BUY);
  assert.equal(attr(c, "Location"), "36.8, 30.7");
  assert.equal(attr(c, "Location precision"), "site");
});

test("the planting partner is named when there is one", () => {
  assert.equal(attr(buildCertificate(batch(), 1, URI, BUY), "Planted by"), "Example Nursery");
});

test("a self-documented planting simply has no partner attribute", () => {
  const c = buildCertificate(batch({ partners: [] }), 1, URI, BUY);
  assert.equal(attr(c, "Planted by"), undefined);
  assert.equal(attr(c, "Record hash"), recordHash(batch({ partners: [] })));
});

test("an invalid record cannot produce a certificate", () => {
  assert.throws(() => buildCertificate(batch({ evidence: [] }), 1, URI, BUY));
});

test("a missing record uri is rejected", () => {
  assert.throws(() => buildCertificate(batch(), 1, "   ", BUY), TypeError);
});

test("buildAllCertificates returns one per tree, in order", () => {
  const certs = buildAllCertificates(batch({ treeCount: 3 }), URI, BUY);
  assert.equal(certs.length, 3);
  assert.deepEqual(certs.map((c) => attr(c, "Tree")), ["1 of 3", "2 of 3", "3 of 3"]);
});

test("verification passes for a certificate and its own record", () => {
  const b = batch();
  assert.deepEqual(verifyCertificate(buildCertificate(b, 1, URI, BUY), b), { ok: true, problems: [] });
});

test("verification fails when the record has been edited after issuance", () => {
  const original = batch();
  const cert = buildCertificate(original, 1, URI, BUY);

  // The issuer quietly inflates the count after handing out certificates.
  const tampered = batch({ treeCount: 500 });
  const result = verifyCertificate(cert, tampered);

  assert.equal(result.ok, false);
  assert.match(result.problems.join("\n"), /record hash does not match/);
});

test("verification fails when the certificate belongs to another batch", () => {
  const cert = buildCertificate(batch(), 1, URI, BUY);
  const other = batch({ batchId: "SAP-2026-002" });

  const result = verifyCertificate(cert, other);
  assert.equal(result.ok, false);
  assert.match(result.problems.join("\n"), /batch id does not match/);
});

test("a certificate stripped of its hash fails verification", () => {
  const cert = buildCertificate(batch(), 1, URI, BUY);
  cert.attributes = cert.attributes.filter((a) => a.trait_type !== "Record hash");

  const result = verifyCertificate(cert, batch());
  assert.equal(result.ok, false);
  assert.match(result.problems.join("\n"), /carries no record hash/);
});

test("the purchase price is recorded, because it cannot be added later", () => {
  const c = buildCertificate(batch(), 1, URI, BUY);
  assert.equal(attr(c, "Paid (USD)"), "1.75");
  assert.equal(attr(c, "SAPN equivalent"), "175");
  assert.equal(attr(c, "Reference price"), "Section 7 sale price ($0.01)");
});

test("the yield cap follows from what was paid", () => {
  /* Section 9.3: 10% of the SAPN paid. $1.75 at $0.01 is 175 SAPN, so 17.5/yr. */
  assert.equal(yieldCapPerYear(buildCertificate(batch(), 1, URI, BUY)), 17.5);
});

test("a bigger purchase carries a proportionally bigger cap", () => {
  const rich: Purchase = { ...BUY, usd: 17.5 };
  assert.equal(yieldCapPerYear(buildCertificate(batch(), 1, URI, rich)), 175);
});

test("a certificate without a price cannot state a yield cap", () => {
  const c = buildCertificate(batch(), 1, URI, BUY);
  c.attributes = c.attributes.filter((a) => a.trait_type !== "SAPN equivalent");
  assert.throws(() => yieldCapPerYear(c), /underivable/);
});

test("a free or zero-priced tree is rejected rather than given a zero cap", () => {
  assert.throws(() => buildCertificate(batch(), 1, URI, { ...BUY, usd: 0 }), RangeError);
});

test("a zero reference price is rejected — it is the divisor", () => {
  assert.throws(() => buildCertificate(batch(), 1, URI, { ...BUY, sapnPriceUsd: 0 }), RangeError);
});

// ============================================ iki numaralandirma semasi

/* Bu dosyada iki farkli sema var ve karistirilmalari uretimde mint'i
   durdurdu:

     buildCertificate   parti ICI numara, 1..treeCount
     certificateName    cuzdan bazli kumulatif numara, sinirsiz

   fulfill-orders cuzdan bazli numara uretiyordu ama ismi buildCertificate'ten
   aliyordu. 24 sertifika tutan bir aliciya 1 agaclik partiden bir agac
   dustugunde numara 25 oldu ve kontrol bunu "25, 1'i asiyor" diye okuyup
   basimi reddetti. Asagidaki iki test ikisinin de dogru davrandigini ve
   ayri kaldigini sabitliyor. */

test("cuzdan bazli numara parti buyuklugunu asabilir - uretimdeki hatanin nobetcisi", () => {
  // Tam senaryo: alici 24 tutuyor, parti 1 agac, sirada 25 var.
  assert.equal(certificateName("SAP-2026-08-29", 25), "SAP-2026-08-29 · Tree 25");
});

test("buildCertificate parti ici numarayi sinirlamaya devam ediyor", () => {
  // anchor-batch 1..treeCount veriyor; orada bu kontrol dogru ve kalmali.
  assert.throws(() => buildCertificate(batch({ treeCount: 1 }), 25, URI, BUY), RangeError);
});
