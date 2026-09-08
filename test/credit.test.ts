/**
 * Kredi kaydi — Model 1'in sema tarafi.
 *
 * 9 Eylul 2026 karari: kredi geliri bir gelir kalemi olacak (§13.4'teki dort
 * kosul saglandiginda), ve kredisi satilan agacin karbonu artik bizim degil.
 *
 * Kritik tasarim noktasi: kredi, agaci sayactan CIKARMIYOR. Agac gercekten
 * dikildi ve dikili kalmaya devam ediyor; §13.2 zaten "toprakta duran agaci
 * saymayan sayac baska turlu bir yanlislik" diyor. Cikan sey EMILIM: krediyi
 * alici tuttugu anda o karbon onun, ve §13.3 olcutu "bizim agaclarimizin"
 * emilimini sayiyor.
 *
 * Yani iki sayi ayrisiyor:
 *   agac sayaci      -> degismez
 *   iddia edilen emilim -> kredisi satilmamis agaclardan
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { validate, countsAsPlanted, evidenceTier, SCHEMA_ID,
         type BatchRecord } from "../src/schema.ts";

const kredi = (over: Partial<BatchRecord> = {}): BatchRecord => ({
  schema: SCHEMA_ID,
  batchId: "SAP-CRD-2039-001",
  kind: "credit",
  treeCount: 500,
  species: "Pinus brutia",
  issuedAt: "2039-04-01",
  drawsFrom: ["SAP-2029-014"],
  registry: { name: "Verra", reference: "VCU-123456", url: "https://registry.verra.org/x" },
  evidence: [{ type: "certificate", sha256: "a".repeat(64), uri: "https://arweave.net/c" }],
  ...over,
} as BatchRecord);

test("gecerli bir kredi kaydi kabul ediliyor", () => {
  assert.deepEqual(validate(kredi()), []);
});

test("kredi sayaca girmiyor", () => {
  assert.equal(countsAsPlanted(kredi()), false);
  assert.equal(countsAsPlanted({ kind: "planting" }), true);
});

test("krediye kanit kademesi verilmiyor", () => {
  /* Kademe bir DIKIMIN kanitini notluyor. Kredi dikim degil; kademe
     verilseydi sayimda yeri varmis gibi gorunurdu. */
  assert.equal(evidenceTier(kredi()), null);
});

test("kredi dikim tarihi tasiyamaz", () => {
  const p = validate(kredi({ plantedAt: "2039-04-01" }));
  assert.ok(p.some((x) => /cannot carry plantedAt/.test(x)),
    "kredi kaydina dikim tarihi sizdi: " + JSON.stringify(p));
});

test("kredi hangi partiden cektigini soylemek zorunda", () => {
  for (const bozuk of [undefined, [], [""], ["A", "A"]]) {
    const p = validate(kredi({ drawsFrom: bozuk as string[] }));
    assert.ok(p.length > 0, "drawsFrom = " + JSON.stringify(bozuk) + " kabul edildi");
  }
  /* Kendine dayanan bir kredi, cikarilacak sayiyi kendi uretir. */
  const kendi = validate(kredi({ drawsFrom: ["SAP-CRD-2039-001"] }));
  assert.ok(kendi.some((x) => /cannot draw on itself/.test(x)), JSON.stringify(kendi));
});

test("kredi kayit sistemini ve referansini soylemek zorunda", () => {
  for (const bozuk of [undefined, {}, { name: "Verra" }, { name: "", reference: "x" }]) {
    const p = validate(kredi({ registry: bozuk as never }));
    assert.ok(p.some((x) => /must name its registry/.test(x)),
      "registry = " + JSON.stringify(bozuk) + " kabul edildi");
  }
});

test("kredi alanlari dikim ya da sponsorship kaydina sizamaz", () => {
  /* Bu alanlar bir dikim kaydinda gorunurse, o kaydin emiliminin bir kismi
     satilmis gibi okunur ama cikarma yapilmaz -- sessiz bir cifte sayim. */
  for (const alan of ["drawsFrom", "registry", "issuedAt"] as const) {
    const dikim: Record<string, unknown> = {
      schema: SCHEMA_ID, batchId: "SAP-T", treeCount: 10, species: "s",
      plantedAt: "2029-01-01",
      location: { lat: 36.8, lon: 30.7, precision: "site" },
      partners: [{ name: "TEMA", role: "planting" }],
      evidence: [{ type: "photo", sha256: "b".repeat(64), uri: "u" }],
    };
    dikim[alan] = alan === "registry" ? { name: "V", reference: "r" }
                : alan === "issuedAt" ? "2039-01-01" : ["X"];
    const p = validate(dikim);
    assert.ok(p.some((x) => x.includes(alan)),
      alan + " bir dikim kaydinda kabul edildi: " + JSON.stringify(p));
  }
});

test("creditable yalniz dikimde, ve varsayilani yok sayilir", () => {
  /* §13.4 krediyi "sertifika olarak hic satilmamis dikimlere" siniriyor.
     Belge bunu soyluyordu, hicbir sey zorlamiyordu: bir kredi sertifikalari
     basilmis herhangi bir partiyi gosterebiliyordu -- yani alici agaci
     fonlamisken karbonu da satilabiliyordu. Alan bunu acikca beyan ettiriyor.

     Varsayilan FALSE olmak zorunda, iki yonden: bu alan var olmadan once
     cipalanmis her kayit sertifikayla fonlanmis, ve hash'leri degisemez --
     true varsayilani hepsini geriye donuk krediye acardi. Ve alani koymayi
     unutan bir dikim kapali kalir, yani hata bizim aleyhimize duser. */
  const dikim: Record<string, unknown> = {
    schema: SCHEMA_ID, batchId: "SAP-T", treeCount: 10, species: "s",
    plantedAt: "2029-01-01",
    location: { lat: 36.8, lon: 30.7, precision: "site" },
    partners: [{ name: "TEMA", role: "planting" }],
    evidence: [{ type: "photo", sha256: "b".repeat(64), uri: "u" }],
  };
  assert.deepEqual(validate({ ...dikim, creditable: true }), []);
  assert.deepEqual(validate({ ...dikim, creditable: false }), []);
  assert.ok(validate({ ...dikim, creditable: "yes" }).some((x) => /true or false/.test(x)));

  /* Sponsorship ya da kredi kaydinda anlami yok. */
  assert.ok(validate(kredi({ creditable: true } as never))
    .some((x) => /creditable belongs to a planting/.test(x)));
});

test("bilinmeyen kind hala reddediliyor", () => {
  const p = validate(kredi({ kind: "offset" as never }));
  assert.ok(p.some((x) => /kind must be/.test(x)), JSON.stringify(p));
});

/* --------------------------------------------------- belge tarafi

   Kural, kredi geliri masaya gelmeden once yazili olmali. Sonradan yazilan
   bir kural, yazildigi anda cikari olan birinin kurali olur.                */

import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const belge = readFileSync(
  join(dirname(fileURLToPath(import.meta.url)), "..", "..",
       "Sapling Network", "whitepaper-v2.md"), "utf8").replace(/\s+/g, " ");

test("kredisi satilan agacin sayacta kaldigi, emilimden ciktigi yazili", () => {
  assert.ok(belge.includes("stays in the count and leaves the absorption"),
    "§13.2 kurali yazmiyor");
  assert.ok(belge.includes("**Trees planted does not move.**"),
    "agac sayacinin degismedigi yazmiyor");
  assert.ok(belge.includes("trees whose carbon is still ours"),
    "emilimin hangi agaclardan hesaplandigi yazmiyor");
});

test("kuralin §13.3'teki olcute de baglandigi yazili", () => {
  /* Iki yerde birden yazili olmali: kural §13.2'de, sonucu §13.3'te. Biri
     silinirse digeri dayanaksiz kalir. */
  assert.ok(belge.includes("Trees whose credit has been sold do not count towards it"),
    "§13.3 olcute baglanmamis");
  assert.ok(belge.includes("the honest price of the revenue"),
    "kredi gelirinin bedeli yazilmamis");
});

test("kural emilimin gectigi UC yerde birden yazili", () => {
  /* §13.1 projeksiyonlari uretiyor, §13.2 kurali koyuyor, §13.3 olcute
     bagliyor. Ilk turda §13.1 atlanmisti: kural iki yerde yaziliyken
     rakamlarin yasadigi yerde yoktu, yani tablo kendi basina okundugunda
     hala her agaci bize sayiyordu. */
  assert.ok(belge.includes("Credits sold come out"),
    "§13.1'deki projeksiyonlarda kural yazmiyor");
  assert.ok(belge.includes("reduces what these figures mean *for us*"),
    "§13.1 projeksiyonun kime ait oldugunu soylemiyor");
});

test("kural para masaya gelmeden yazildigini soyluyor", () => {
  assert.ok(belge.includes("while no credit exists and nothing turns on it"),
    "kuralin ne zaman yazildigi belirtilmemis");
});
