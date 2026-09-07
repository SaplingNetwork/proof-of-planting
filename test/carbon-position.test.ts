/**
 * Karbon kredisi duruşu — dört bölüm aynı şeyi söylemeli.
 *
 * Karar 8 Eylul 2026'da verildi. Oncesinde belge kendi icinde tutmuyordu:
 *
 *   §13.4  en dar ve en dikkatli. Soz yalnizca sertifikayla fonlanan agaclar
 *          icin, ve ileride ayri fonlanmis dikimlerden kredi cikabilecegini
 *          acikca yaziyordu.
 *   §8.5   dikkatli: kurumsal dikim "karbon muhasebesi degil, surdurulebilirlik
 *          harcamasi" olarak satiliyor.
 *   §16    duz ve kayitsiz bir yasak. Kapi yok.
 *   yol haritasi / §6.3 / §18
 *          en gevsegi -- ve bir GELIR kalemi: "B2B carbon-offset revenue",
 *          "offset margins", "Corporate carbon-offset partnerships".
 *
 * Yani §16 "mahsup satmayiz" derken yol haritasi mahsup gelirini 2030
 * planinin diregi yapiyordu. Denetim bunu bulurdu.
 *
 * Secilen yol: dar durusta hizalamak. Kredi kapisi §13.4'te acik kaliyor ama
 * hicbir gelir kalemi ona dayanmiyor, ve §16 artik o kosulu isaret ediyor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const doc = readFileSync(
  join(HERE, "..", "..", "Sapling Network", "whitepaper-v2.md"), "utf8");
const flat = doc.replace(/\s+/g, " ");

test("§16 mutlak yasak degil, §13.4'teki kosulu isaret ediyor", () => {
  assert.ok(flat.includes("does not issue carbon credits"),
    "§16'daki temel taahhut kaybolmus");
  assert.ok(flat.includes("Section 13.4 sets out the only condition under which that could change"),
    "§16 hala kayitsiz bir yasak gibi duruyor - §13.4'teki kapiyi isaret etmiyor");
});

test("§13.4 kredi satmamanin ASIL sebebini yaziyor", () => {
  /* Cifte sayim bir sebep, ama tek sebep degil ve en guclusu de degil.
     En guclusu su: karbonu olcmuyoruz. Kredi belirli bir tonaj iddiasidir;
     olcmedigimizi ilan ettigimiz bir sayiyi sertifikalandirmak olurdu. */
  assert.ok(flat.includes("**We do not measure carbon.**"),
    "§13.4'te olcmedigimiz yazmiyor - cifte sayim tek basina birakilmis");
  assert.ok(flat.includes("A credit is a claim to a specific tonnage"),
    "kredinin ne oldugu tanimlanmamis");
});

/**
 * Onceki testin dayanagi: 22 kg'in etiketi `assumed`.
 *
 * Ilk partiler olculup etiket `measured` olursa, §13.4'teki gerekce
 * bayatlar -- olculmus bir sayiyi sertifikalandirmak baska bir tartisma.
 * O gun bu test kirmizi yansin ve karar yeniden ele alinsin.
 */
test("emilim hala `assumed` - §13.4'un gerekcesi buna dayaniyor", () => {
  assert.ok(flat.includes("**Per-tree absorption — *assumed*.**"),
    "emilim artik `assumed` degil: §13.4'teki 'olcmuyoruz' gerekcesi gozden gecirilmeli");
});

/**
 * Hicbir GELIR kalemi mahsup satisi vaat etmemeli.
 *
 * Kelimenin kendisi yasak degil: belge Foundation'in mahsuplamasindan ve
 * Sunrise Stake / ecoToken'dan soz ediyor, ki bunlar baskalarinin isi.
 * Yasak olan, bizim gelirimizi mahsup olarak adlandirmak.
 */
test("kendi gelir kalemlerimiz mahsup dilini kullanmiyor", () => {
  for (const kalip of [
    "carbon-offset revenue",
    "offset margins",
    "B2B offsetting",
    "B2B verified offsetting",
    "Corporate carbon-offset partnerships",
  ]) {
    assert.ok(!flat.includes(kalip),
      "gelir kalemi yine mahsup olarak adlandirilmis: " + kalip);
  }
});

test("baskalarinin mahsuplamasindan soz etmeye devam ediyoruz", () => {
  /* Ustteki testin fazla genis yazilip belgeyi fakirlestirmedigini
     dogruluyor: Foundation'in mahsuplamasi §13.3'un dayanagi. */
  assert.ok(flat.includes("the Foundation's offsetting"),
    "Foundation'in mahsuplamasi silinmis - §13.3'un kiyas noktasi oydu");
});

test("kurumsal satis surdurulebilirlik harcamasi olarak tanimli", () => {
  assert.ok(flat.includes("as sustainability spend rather than as carbon accounting"),
    "§8.5'teki ayrim kaybolmus");
  assert.ok(flat.includes("contribution claims, not compensation claims"),
    "katki/telafi ayrimi kaybolmus");
});
