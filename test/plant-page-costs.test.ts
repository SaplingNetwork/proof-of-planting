/**
 * /plant'in "Where this goes" panelindeki sayilar modelle ayni mi.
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

import { PARAMS, treeCost } from "../src/tokenomics.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = join(HERE, "..", "..", "Sapling Network", "sapling-v6", "plant", "index.html");
const page = readFileSync(PAGE, "utf8");

/** Sayfadaki `var AD = 1.23;` degerini oku. */
function sabit(ad: string): number {
  const m = new RegExp("var\\s+" + ad + "\\s*=\\s*([0-9.]+)\\s*;").exec(page);
  assert.ok(m, ad + " sayfada bulunamadi");
  return Number(m![1]);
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
test("panelin birakugu pay ile yayimlanmis F tavani arasindaki fark olculuyor", () => {
  const kalan = PARAMS.price.treeUsd - sabit("COST_PLANT") - sabit("COST_WATCH");
  const F = PARAMS.price.maxMarginUsd;

  assert.ok(kalan > 0, "fiyat dikim + izlemeyi karsilamiyor");

  /* Bilinen ve acik durum. Sayi degisirse bu test kirmizi olur ve karar
     yeniden ele alinir -- ki amaci bu. */
  assert.ok(
    Math.abs(kalan - 0.875) < 0.005,
    "panelin birakugu pay " + kalan.toFixed(3) + " oldu (F = " + F.toFixed(2) +
      "). Fiyat ya da maliyet degismis: §8.1.1'deki USDC/F sorusu yeniden bakilmali.",
  );
});
