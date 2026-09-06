/**
 * Sitedeki sabitler modeldeki degerlerle ayni mi.
 *
 * Panel alicinin $1,50'sinin nereye gittigini gosteriyor: dikim, uc yillik
 * izleme, ve kalan. Uc sayinin ikisi sayfada SABIT yaziliydi ve hicbir sey
 * onlari modelle karsilastirmiyordu.
 *
 * Sonucu 6 Eylul 2026'da goruldu. Whitepaper'daki $1,00 partner maliyeti bir
 * olcum degil tahmindi; duzeltildi, model ve belge guncellendi -- ama sayfa
 * kendi kopyasini tutuyordu ve alicilara hala $1,00 gosteriyordu. Duzeltmenin
 * ulasmadigi ucuncu yerdi, ve ancak ekran goruntusune bakarken fark edildi.
 *
 * Ayni sayinin iki yerde yazilmasi sorun degil; iki yerde yazilip
 * KARSILASTIRILMAMASI sorun.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { PARAMS, MEASUREMENTS, treeCost } from "../src/tokenomics.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const SITE = join(HERE, "..", "..", "Sapling Network", "sapling-v6");
const sayfa = (ad: string) => readFileSync(join(SITE, ad, "index.html"), "utf8");

const page = sayfa("plant");

/**
 * Sayfadaki `var AD = 1.23` degerini oku.
 *
 * Ayni ad birden fazla kez taniniyorsa HEPSI okunur ve hepsinin ayni olmasi
 * beklenir. Tek gecisi okuyup gecmek, ikinci bir tanimin sessizce kaymasini
 * gizlerdi -- ki /plant'te 22 iki ayri sabitte, olum orani iki ayri sabitte
 * yaziliydi, yani bu dosyada tam olarak o risk var.
 */
function sabit(ad: string, kaynak = page): number {
  /* `var A = 1;` kadar `var A = 1, B = 2;` de yakalanmali -- /home ucunu
     tek satirda taniyor ve yalniz `var`a bakan bir kalip ilkini bulup
     digerlerini gormuyordu. */
  const re = new RegExp("(?:var\\s+|,\\s*)" + ad + "\\s*=\\s*([0-9.]+)", "g");
  const hepsi: number[] = [];
  for (let m = re.exec(kaynak); m; m = re.exec(kaynak)) hepsi.push(Number(m[1]));

  assert.ok(hepsi.length > 0, ad + " sayfada bulunamadi");
  for (const v of hepsi) {
    assert.equal(v, hepsi[0],
      ad + " ayni dosyada iki farkli deger tasiyor: " + hepsi.join(", "));
  }
  return hepsi[0];
}

test("sayfadaki dikim maliyeti modeldeki First Grove maliyeti", () => {
  assert.equal(sabit("COST_PLANT"), PARAMS.costCurve[0].costPerTree,
    "sayfa ile model ayri dikim maliyeti soyluyor");
});

test("sayfadaki izleme maliyeti modeldekiyle ayni", () => {
  const monitoring = treeCost().lines.find((l) => /Monitoring/.test(l.label))!.usd;
  assert.equal(sabit("COST_WATCH"), monitoring);
});

/* Fiyat sayfada sabit degil: PRICE_USD null baslayip pricing.json'dan
   yukleniyor. Yani fiyatin tek kaynagi zaten var -- kontrol edilecek yer
   sayfa degil o dosya. */
const pricing = JSON.parse(
  readFileSync(join(HERE, "..", "..", "Sapling Network", "sapling-v6", "pricing.json"), "utf8"),
);

test("pricing.json modeldeki fiyatla ayni", () => {
  assert.equal(pricing.usdPerTree, PARAMS.price.treeUsd);
  assert.equal(pricing.sapnReferenceUsd, PARAMS.price.sapnUsd);
  assert.equal(sabit("SAPN_REF_USD"), PARAMS.price.sapnUsd);
});

/**
 * §8.1.1: "fiyat degisiklikleri en az 30 gun once duyurulur".
 *
 * Bu bir taahhut ve tek dosyada iki tarihle kontrol edilebiliyor. Fiyat
 * degistirilirken acele edilirse -- ki asil o zaman acele edilir -- test
 * kirmizi olur.
 */
test("fiyat degisikligi en az 30 gun once duyurulmus", () => {
  const gun = 24 * 60 * 60 * 1000;
  const duyuru = Date.parse(pricing.announcedAt);
  const yururluk = Date.parse(pricing.effectiveFrom);
  assert.ok(Number.isFinite(duyuru) && Number.isFinite(yururluk), "tarihler okunamadi");
  assert.ok((yururluk - duyuru) / gun >= 30,
    "duyuru ile yururluk arasi " + ((yururluk - duyuru) / gun) + " gun; en az 30 olmali");
});

/**
 * Panelin "verification & operations" satiri, fiyattan dikim ve izleme
 * cikinca kalan. F ise §8.1.1'de yayimlanmis isletme marji TAVANI.
 *
 * Bu test bir hatayi engellemek icin degil, GORUNUR tutmak icin var: su an
 * kalan F'nin cok ustunde, cunku sayfa USDC ile odeniyor ve USDC geri
 * donmuyor -- kural ise SAPN odemesinin yarisinin havuza dondugunu varsayip
 * hazineye P/2 geldigini kabul ediyor. Fiyat karari verildiginde bu test ya
 * yesile doner ya da bilerek guncellenir; sessizce gecistirilemez.
 */
test("panelin dorduncu dilimi F'yi asan fark, ve belgede ayni sayi yaziyor", () => {
  const P = pricing.usdPerTree;
  const C = sabit("COST_PLANT");
  const watch = sabit("COST_WATCH");
  const F = sabit("MARGIN_CAP");

  assert.equal(F, PARAMS.price.maxMarginUsd, "sayfadaki F modeldekinden farkli");

  /* Panelin ucuncu dilimi F'nin izleme disinda kalani, dorduncusu F'yi asan
     fark. Ikisini tek kalemde toplamak "verification & operations"i
     oldugundan buyuk gosterirdi -- 8 Eylul oncesi tam olarak oyleydi. */
  const rest = P - C - watch;
  const ops = Math.min(rest, F - watch);
  const treasury = rest - ops;

  assert.ok(Math.abs(ops - 0.155) < 0.005, "isletme payi " + ops.toFixed(3));
  assert.ok(Math.abs(treasury - 0.72) < 0.005, "hazine payi " + treasury.toFixed(3));

  /* Ayni sayi belgede de yaziyor. Ikisi ayrisirsa sayfa bir sey, §8.1.1
     baska sey soyler -- bu dosyanin var olma sebebi o. */
  const doc = readFileSync(
    join(HERE, "..", "..", "Sapling Network", "whitepaper-v2.md"), "utf8");
  assert.ok(doc.includes("$" + treasury.toFixed(2) + " per tree"),
    "§8.1.1'de $" + treasury.toFixed(2) + " per tree yazmiyor");
});

test("fidan geliri SAPN almiyor - §16'nin reddettigi bag", () => {
  /* Fazlayi SAPN alip likiditeye kilitlemek onerildi ve reddedildi: §16
     tokenin proje gelirleri uzerinde hicbir hak tasimadigini soyluyor, ve
     alicinin odemesini tokene yonlendirmek tam o bagi kurardi. Karar
     belgede yaziyor; buradaki test yazili kalmasini sagliyor. */
  const doc = readFileSync(
    join(HERE, "..", "..", "Sapling Network", "whitepaper-v2.md"), "utf8");
  const flat = doc.replace(/\s+/g, " ");
  assert.ok(flat.includes("What the difference does **not** do is buy SAPN"),
    "fazlanin SAPN almadigi belgede yazmiyor");
  assert.ok(flat.includes("is not locked into liquidity"),
    "likiditeye kilitlenmedigi belgede yazmiyor");
});

/* ------------------------------------------------ karbon ve getiri sabitleri

   Hepsi modelde de yaziyor ve hicbiri karsilastirilmiyordu. 22 kg /plant'te
   IKI ayri sabitte (ABSORB_KG, KG_PER_TREE), olum orani yine IKI ayri
   sabitte (MORTALITY = 0.20, SURVIVAL = 0.8) duruyor: dort kopya, iki sayi,
   tek dosya.                                                                */

test("/plant'teki agac basi emilim modeldeki olcumle ayni", () => {
  const beklenen = MEASUREMENTS.kgPerTreePerYear.value;
  assert.equal(sabit("ABSORB_KG"), beklenen);
  assert.equal(sabit("KG_PER_TREE"), beklenen,
    "ikinci kopya kaymis - ayni sayfada iki farkli emilim degeri");
});

test("/plant'teki olum orani modeldekiyle ayni, iki yazilisiyla birlikte", () => {
  const m = PARAMS.carbon.mortality;
  assert.equal(sabit("MORTALITY"), m);
  /* SURVIVAL ayni sayinin tumleyeni. Biri elle degistirilip digeri
     unutulursa sayfa kendi icinde celisir. */
  assert.ok(Math.abs(sabit("SURVIVAL") - (1 - m)) < 1e-9,
    "SURVIVAL, 1 - MORTALITY degil: " + sabit("SURVIVAL") + " vs " + (1 - m));
});

test("/plant'teki getiri tavani modeldekiyle ayni", () => {
  assert.equal(sabit("CAP_RATE"), PARAMS.treeYield.cap);
});

/* ------------------------------------------------------------- ana sayfa

   /home kendi staking hesaplayicisini calistiriyor ve fiyati KENDI
   kopyasindan okuyor -- pricing.json'dan degil. Fiyat degistiginde /plant
   guncellenir, /home eski fiyatla hesaplamaya devam ederdi.                 */

test("/home'daki fiyat ve referans, pricing.json ile ayni", () => {
  const home = sayfa("home");
  assert.equal(sabit("TREE_USD", home), pricing.usdPerTree,
    "ana sayfa pricing.json'dan farkli bir fiyatla hesapliyor");
  assert.equal(sabit("SAPN_USD", home), pricing.sapnReferenceUsd);
});

test("/home'daki dikim payi modeldeki asgari payla ayni", () => {
  assert.equal(sabit("PLANT_SHARE", sayfa("home")), PARAMS.plantingShare.m0);
});
