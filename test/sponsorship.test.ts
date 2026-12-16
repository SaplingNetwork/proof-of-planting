/**
 * Sponsorship kaydi: para akti, agac henuz yok.
 *
 * Bu tur, Tree-Nation alimindan cikti. Sertifika "12 Trees" diyor ve 5 Eylul
 * tarihini tasiyor, ama kendi dipnotu sponsorlugun "upcoming planting season"da
 * dikilecek bir agaca karsilik gelebilecegini soyluyor -- ve projenin kendi
 * guncellemesi o mangrovlarin Kasim'da toprağa girecegini yaziyor. Eylul'de
 * "12 agac dikildi" yazmak, kimsenin kasten yapmadigi turden bir abartma olurdu.
 *
 * Testlerin isi, dogru davranisi tesvik etmek degil, YANLISINI imkansiz
 * kilmak: sponsorship kaydi dikim tarihi TASIYAMAZ.
 */
import { test } from "node:test";
import { needs } from "./needs.ts";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { validate, countsAsPlanted, type BatchRecord } from "../src/schema.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const RECORDS = join(HERE, "..", "records");

const partners = [
  { name: "Tree-Nation", role: "planting" as const },
  { name: "Sapling Network", role: "funding" as const },
];
const cert = { type: "certificate" as const, sha256: "a".repeat(64), uri: "https://arweave.net/x" };
const photo = { type: "photo" as const, sha256: "b".repeat(64), uri: "https://arweave.net/y" };
const base = {
  schema: "proof-of-planting/v1" as const,
  batchId: "T",
  treeCount: 12,
  species: "Bruguiera gymnorhiza",
  partners,
};
const site = { lat: -5.1, lon: 39.0, precision: "site" as const };

test("sponsorship dikim tarihi tasiyamaz", () => {
  const p = validate({ ...base, kind: "sponsorship", fundedAt: "2026-09-05",
    plantedAt: "2026-09-05", evidence: [cert] });
  assert.ok(p.some((x) => x.includes("cannot carry plantedAt")),
    "sponsorship'e dikim tarihi konabildi: " + p.join("; "));
});

test("sponsorship konum olmadan gecerli", () => {
  /* Para aktiginda saha cogu zaman belli degil. Projenin ana koordinatini
     yazmak alternatif degil: bizim ilk vakamizda mangrovlari yuz km icerideki
     bir dag ormanina koyardi. */
  assert.deepEqual(
    validate({ ...base, kind: "sponsorship", fundedAt: "2026-09-05", evidence: [cert] }),
    [],
  );
});

test("sponsorship sertifika veya fatura ister, fotograf yetmez", () => {
  const only = validate({ ...base, kind: "sponsorship", fundedAt: "2026-09-05", evidence: [photo] });
  assert.ok(only.some((x) => x.includes("certificate or an invoice")), only.join("; "));
  const withInvoice = validate({ ...base, kind: "sponsorship", fundedAt: "2026-09-05",
    evidence: [{ ...cert, type: "invoice" as const }] });
  assert.deepEqual(withInvoice, []);
});

test("dikim konum ister, fundedAt istemez; fotograf artik sart degil", () => {
  /* Fotografsiz dikim gecerli -- ama witnessed olamaz, documented kalir. */
  assert.deepEqual(
    validate({ ...base, plantedAt: "2026-11-15", location: site, evidence: [cert] }), []);
  assert.ok(validate({ ...base, plantedAt: "2026-11-15", evidence: [photo] })
    .some((x) => x.includes("location is required")));
  assert.ok(validate({ ...base, plantedAt: "2026-11-15", fundedAt: "2026-09-05",
    location: site, evidence: [photo] }).some((x) => x.includes("fundedAt belongs to a sponsorship")));
});

test("kind yoksa kayit dikimdir - eski kayitlarin anlami degismedi", needs("records"), () => {
  /* Bu kayitlarin hash'leri zincirde. Varsayilan baska bir sey olsaydi
     hepsinin anlami sessizce degisirdi. */
  assert.equal(countsAsPlanted({ kind: undefined }), true);
  assert.equal(countsAsPlanted({ kind: "planting" }), true);
  assert.equal(countsAsPlanted({ kind: "sponsorship" }), false);

  const files = readdirSync(RECORDS).filter((f) => f.endsWith(".json"));
  assert.ok(files.length > 0, "records/ bos");
  for (const f of files) {
    const rec = JSON.parse(readFileSync(join(RECORDS, f), "utf8")) as BatchRecord;
    assert.deepEqual(validate(rec), [], f + " artik gecerli degil");
  }
});

test("gecersiz kind reddediliyor", () => {
  const p = validate({ ...base, kind: "donation", fundedAt: "2026-09-05", evidence: [cert] } as unknown);
  assert.ok(p.some((x) => x.includes("kind must be")), p.join("; "));
});

/* fulfils, taahhut ile ifayi KAYIT duzeyinde birbirine baglar. notes icindeki
   bir cumle hicbir seyi engellemez; alan, ayni agaclarin iki kez sayilmasini
   mutabakatin gorebilmesini saglar. */
test("fulfils yalniz dikimde, ve kendini karsilayamaz", () => {
  const plant = { ...base, plantedAt: "2026-11-15", location: site, evidence: [photo] };
  assert.deepEqual(validate({ ...plant, fulfils: ["SAP-SPON-2026-09-05"] }), []);

  const onSponsorship = validate({ ...base, kind: "sponsorship", fundedAt: "2026-09-05",
    evidence: [cert], fulfils: ["X"] });
  assert.ok(onSponsorship.some((x) => x.includes("discharges nothing")), onSponsorship.join("; "));

  assert.ok(validate({ ...plant, fulfils: [plant.batchId] })
    .some((x) => x.includes("cannot discharge itself")));
  assert.ok(validate({ ...plant, fulfils: ["S", "S"] })
    .some((x) => x.includes("same sponsorship twice")));
  assert.ok(validate({ ...plant, fulfils: [] })
    .some((x) => x.includes("non-empty array")));
});

test("sponsorship vaat edilen yeri yazabilir, ama bilmedigini iddia edemez", () => {
  /* Yazmasi iyi: kayit degismez, ortak sonradan baska yere dikerse iki kayit
     yan yana durur ve hikayenin degistigi gorunur. Yapamayacagi sey noktayi
     bildigini soylemek -- ortada dikilmis agac yok. */
  const S = { ...base, kind: "sponsorship" as const, fundedAt: "2026-09-05", evidence: [cert] };
  assert.deepEqual(validate({ ...S, location: { lat: -4.7, lon: 38.3, precision: "region" } }), []);
  assert.deepEqual(validate({ ...S, location: { lat: 36.8, lon: 30.7, precision: "site" } }), []);
  for (const precision of ["plot", "tree"] as const) {
    assert.ok(
      validate({ ...S, location: { lat: 36.8, lon: 30.7, precision } })
        .some((x) => x.includes("cannot claim " + precision)),
      precision + " kabul edildi",
    );
  }
});

test("document turu kanit kabul ediliyor, ama odemenin yerini tutmuyor", () => {
  /* Arazi tahsisi, dikim oncesi baseline etudu, isletme plani -- hicbiri
     fotograf/sertifika/fatura degil, ve bazilari sonradan URETILEMEZ. Kanit
     dizisine girerler. Ama bir sponsorship'in kaniti PARANIN AKTIGINI
     gosteren belgedir; arazi sozlesmesi onun yerine gecmez. */
  const doc = { type: "document" as const, sha256: "c".repeat(64), uri: "https://arweave.net/d" };
  const plant = { ...base, plantedAt: "2026-11-15", location: site, evidence: [photo, doc] };
  assert.deepEqual(validate(plant), []);

  const sponsOnlyDoc = { ...base, kind: "sponsorship" as const, fundedAt: "2026-09-05",
    evidence: [doc] };
  assert.ok(validate(sponsOnlyDoc).some((x) => x.includes("certificate or an invoice")),
    "odeme kaniti olmadan sponsorship gecti");

  assert.deepEqual(validate({ ...sponsOnlyDoc, evidence: [cert, doc] }), []);
});
