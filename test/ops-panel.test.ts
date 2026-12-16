// needs: site
/**
 * Panelin urettigi kayit, semanin kabul ettigi kayit olmali.
 *
 * /ops paneli kayitlari elle yazmaktan kurtarmak icin var. Ama kaydin bicimini
 * iki yer biliyor: sema (burada) ve panelin buildRecord'u (sitede, tarayici
 * JavaScript'i). Ayrisirlarsa hata gec ve pahali ortaya cikar -- panel bir sey
 * uretir, dogrulayici reddeder, ve bu ancak yayimlama aninda gorulur.
 *
 * Bu test paneli calistirmiyor; buildRecord'un KAYNAGINI cikarip sahte bir
 * form uzerinde kosuyor ve ciktisini gercek validate()'e veriyor. Ayni yontem
 * canonical-parity testinde de kullaniliyor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { validate, evidenceTier, SCHEMA_ID, type BatchRecord } from "../src/schema.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const PANEL = join(HERE, "..", "..", "Sapling Network", "sapling-v6", "ops", "index.html");

/** Panelden buildRecord'u sokup calistirilabilir hale getir. */
function loadBuildRecord(): (cap: number, form: Record<string, unknown>) => BatchRecord {
  const html = readFileSync(PANEL, "utf8");
  const start = html.indexOf("function buildRecord(cap){");
  assert.ok(start > 0, "panelde buildRecord bulunamadi");

  // Ayni girintideki kapanisa kadar oku.
  let depth = 0, end = -1;
  for (let i = start; i < html.length; i++) {
    if (html[i] === "{") depth++;
    else if (html[i] === "}") {
      depth--;
      if (depth === 0) { end = i + 1; break; }
    }
  }
  assert.ok(end > start, "buildRecord'un kapanisi bulunamadi");
  const src = html.slice(start, end);

  /* buildRecord'un disaridan bekledigi uc sey var. Testte sahteleri
     veriliyor; ilgilendigimiz sey kaydin BICIMI, kimlik uretimi degil. */
  const make = new Function(
    "form",
    `
    const document = {
      getElementById(id) {
        return { value: String(form[id] ?? ""), checked: !!form[id], };
      },
    };
    const window = { SaplingOps: { SCHEMA_ID: ${JSON.stringify(SCHEMA_ID)} } };
    const batchId = () => "SAP-TEST-001";
    const photoHash = form.__photoHash ?? null;
    const photoUri = () => "https://arweave.net/photo";
    ${src}
    return buildRecord;
    `,
  );
  return (cap, form) => make(form)(cap) as BatchRecord;
}

const buildRecord = loadBuildRecord();

const PHOTO = "a".repeat(64);

test("panel gecerli bir DIKIM kaydi uretiyor", () => {
  const rec = buildRecord(40, {
    fKind: "planting",
    fSpecies: "Pinus brutia",
    fDate: "2026-11-15",
    fLat: "36.884", fLon: "30.704", fPrec: "site",
    fPlanter: "TEMA", fVerifier: "Orman Isletme",
    __photoHash: PHOTO,
  });
  assert.deepEqual(validate(rec), [], JSON.stringify(rec));
  assert.equal(rec.plantedAt, "2026-11-15");
  assert.equal(rec.fundedAt, undefined, "dikime fundedAt konmus");
  assert.equal(evidenceTier(rec), "witnessed");
});

test("panel gecerli bir SPONSORSHIP kaydi uretiyor", () => {
  const rec = buildRecord(12, {
    fKind: "sponsorship",
    fSpecies: "Bruguiera gymnorhiza",
    fFunded: "2026-09-05",
    fDate: "2026-09-05",           // formda kalmis eski deger
    fPlanter: "Tree-Nation",
    fAllocated: true,
    __photoHash: null,
    fCert: true,
  });
  /* Kanit dizisini panel fotograftan kuruyor; sponsorship'te fotograf yok, o
     yuzden sertifikayi burada ekliyoruz -- panelin kanit akisi ayri bir adim. */
  rec.evidence.push({ type: "certificate", sha256: "b".repeat(64), uri: "https://arweave.net/c" });

  assert.deepEqual(validate(rec), [], JSON.stringify(rec));
  assert.equal(rec.kind, "sponsorship");
  assert.equal(rec.fundedAt, "2026-09-05");
  assert.equal(rec.plantedAt, undefined,
    "formda kalmis dikim tarihi sponsorship kaydina sizdi — semanin reddettigi tam bu");
  assert.equal(rec.allocated, true);
  assert.equal(evidenceTier(rec), null, "sponsorship'e kademe verilmis");
});

test("fulfils yalniz dikimde ve virgulle ayriliyor", () => {
  const plant = buildRecord(40, {
    fKind: "planting", fSpecies: "s", fDate: "2026-11-15",
    fLat: "36.8", fLon: "30.7", fPrec: "site",
    fPlanter: "TEMA", fVerifier: "OI", __photoHash: PHOTO,
    fFulfils: "SAP-SPON-2026-09-05,  SAP-SPON-2026-10-01 ",
  });
  assert.deepEqual(plant.fulfils, ["SAP-SPON-2026-09-05", "SAP-SPON-2026-10-01"]);
  assert.deepEqual(validate(plant), []);

  const spons = buildRecord(12, {
    fKind: "sponsorship", fSpecies: "s", fFunded: "2026-09-05",
    fPlanter: "TN", fFulfils: "SAP-SPON-2026-09-05",
  });
  assert.equal(spons.fulfils, undefined, "sponsorship'e fulfils sizdi");
});

test("konum verilmediyse alan hic konmuyor", () => {
  /* Bos bir enlem/boylam NaN uretirdi ve kayit sessizce gecersiz olurdu. */
  const rec = buildRecord(12, {
    fKind: "sponsorship", fSpecies: "s", fFunded: "2026-09-05", fPlanter: "TN",
  });
  assert.equal(rec.location, undefined);
  rec.evidence.push({ type: "invoice", sha256: "c".repeat(64), uri: "u" });
  assert.deepEqual(validate(rec), []);
});
