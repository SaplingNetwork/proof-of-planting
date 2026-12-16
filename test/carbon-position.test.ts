// needs: site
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
  /* 9 Eylul: "tek kosul" ifadesi "kosullar"a cevrildi, cunku §13.4 artik dort
     kosul sayiyor ve kredi ihracini bir YONELIM olarak yaziyor. Bu testi o
     degisiklik kirdi -- dogru davranis: sabitledigim ifadeyi degistirdigimde
     bilerek mi degistirdigimi sordu. */
  assert.ok(flat.includes("Section 13.4 sets out the conditions under which that could change"),
    "§16 hala kayitsiz bir yasak gibi duruyor - §13.4'teki kosullari isaret etmiyor");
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

/**
 * Kredi ihraci artik "izin verilen ihtimal" degil, yazili bir YONELIM --
 * 9 Eylul 2026 karari. Ama yonelim, sozu bozmadan durmali: dort kosul ve
 * "hicbir gelir kalemi buna dayanmiyor" cumlesi birlikte tutuyor.
 *
 * Bu testin isi, yonelim eklenirken sozun asinmamasini saglamak. Kosullardan
 * biri dusurulurse ya da gelir kalemleri buna dayanmaya baslarsa kirmizi olur.
 */
test("kredi ihraci yonelim olarak yazili, ama dort kosuluyla birlikte", () => {
  assert.ok(flat.includes("stated as an intention rather than a promise"),
    "§13.4 yonelimi bir vaat gibi yaziyor olabilir");

  for (const kosul of [
    "Our own plantings",       // ilavelik
    "Measured absorption",     // assumed'dan cikmasi
    "Scale",                   // sertifikasyon esigi
    "Maturity",                // olgunlasma gecikmesi
  ]) {
    assert.ok(flat.includes("**" + kosul + ".**"),
      "kredi ihracinin kosulu belgeden dusmus: " + kosul);
  }

  /* En onemli cumle bu: yonelim, hicbir sayiyi degistirmiyor. */
  assert.ok(flat.includes("No revenue line, phase target or price in this document assumes it happens"),
    "yonelimin hicbir gelir kalemini etkilemedigi yazmiyor");
  assert.ok(flat.includes("we sell verified plantings and nothing else"),
    "bugun ne sattigimiz yazmiyor");
});

test("§16 ile §13.4 kredi kosullarinda ayni seyi soyluyor", () => {
  /* §16 "tek kosul" diyordu, §13.4 dort kosul sayiyor hale gelince ikisi
     ayristi. Duzeltme sirasinda yaratilan bir tutarsizlikti; test onu
     kapali tutuyor. */
  assert.ok(!flat.includes("the only condition under which that could change"),
    "§16 yine tek kosuldan bahsediyor - §13.4 dort tane sayiyor");
  assert.ok(flat.includes("Section 13.4 sets out the conditions under which that could change"),
    "§16 §13.4'un kosullarini isaret etmiyor");
});

/**
 * D7: §8.4'te "The neutrality claim this supports" diye bir alt baslik vardi
 * ve "$100'lik bir swap kendi ayak izinin 1.000 katini KARSILAR" diyordu.
 * Aritmetigi dogru, ama iddianin TURU §8.5'in reddettigi tur: telafi iddiasi.
 *
 * Yerine kalan sey ayni sayi, farkli cumle: orantiyi anlatiyor, denklik
 * kurmuyor, ve dayandigi varsayimi kendisi soyluyor.
 */
test("§8.4 notrleme degil, katki iddiasi yapiyor", () => {
  assert.ok(!flat.includes("The neutrality claim this supports"),
    "§8.4'teki notrleme basligi geri gelmis");
  assert.ok(!flat.includes("overshoots neutrality"),
    "§8.4 yine notrlemeyi asmaktan bahsediyor");

  assert.ok(flat.includes("It is not a neutralisation, and we do not present it as one"),
    "§8.4 notrleme olmadigini soylemiyor");
  assert.ok(flat.includes("a **contribution claim, not a compensation claim**"),
    "§8.4 katki/telafi ayrimini tekrarlamiyor");

  /* Dayandigi varsayimi kendisi soylemeli: 22 kg olculmus degil. */
  assert.ok(flat.includes("which is *assumed* rather than measured, so it is an illustration of scale and not an accounting"),
    "§8.4 karsilastirmanin varsayima dayandigini soylemiyor");
});

test("katki/telafi ayrimi belgede iki yerde birden yaziyor", () => {
  /* §8.5 asil tanimi veriyor, §8.4 ona atif yapiyor. Biri silinirse digeri
     dayanaksiz kalir. */
  /* §8.5 cogul ("contribution claims, not compensation claims"), §8.4 tekil
     ve arada bir "a" var. Kalip ikisini de gormeli. */
  const n = (flat.match(/contribution claims?, not (?:a )?compensation claims?/g) ?? []).length;
  assert.ok(n >= 2, "ayrim yalnizca " + n + " yerde; §8.4 ve §8.5'te olmali");
});

test("belge kendi emisyonunu mahsupladigini soylemiyor", () => {
  /* D3: §3 Katman 1 "mahsuplamamiz gereken emisyon" diyordu. Biz mahsup
     satmiyoruz ve mahsup iddiasi yapmiyoruz; kendi ayak izimiz icin de
     ayni sey gecerli. */
  assert.ok(!flat.includes("emissions we must offset"),
    "§3 yine kendi emisyonunu mahsupladigini ima ediyor");
  assert.ok(flat.includes("we do not offset it"),
    "§3 mahsuplamadigimizi acikca soylemiyor");
});
