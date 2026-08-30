/**
 * Belgedeki sayilar modelle ayni mi.
 *
 * Neden bu dosya var: Solana'nin emisyon rakami belgede DORT ayri yerde
 * yaziliydi (§4.1, §4.2, §8.4, §13.3) ve her biri elle guncelleniyordu.
 * Sonuc: §8.4 "90.000 agac" derken §13.3 ayni hesabi "500.000" yapiyordu,
 * ve ikisi de modelin rakamiyla uyusmuyordu. Uc farkli dogru cevap.
 *
 * Bu testler belgeyi okuyup modelin urettigi degeri ariyor. Model degisir
 * de belge guncellenmezse test kirmizi olur -- sessizce yanlis kalmaz.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import {
  PARAMS,
  MEASUREMENTS,
  costAtWhichPriceMustFall,
  carbonNegativeTrees,
  absorptionTonnes,
  sapnPerTree,
  symbolTable,
} from "../src/tokenomics.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const DOC = join(HERE, "..", "..", "Sapling Network", "whitepaper-v2.md");
const doc = readFileSync(DOC, "utf8");

/** 199_000 -> "199,000" gibi, belgede yazildigi bicim. */
const grouped = (n: number) => Math.round(n).toLocaleString("en-US");

test("belge okunabiliyor - yol yanlissa digerleri sahte yesil olurdu", () => {
  assert.ok(doc.length > 20_000, "whitepaper-v2.md beklenenden kisa: " + doc.length);
  assert.ok(doc.includes("# 13. Carbon Impact Targets"), "§13 bulunamadi");
});

// ------------------------------------------------------- emisyon rakami

/* Sayarak kontrol ediyoruz, "var mi" diye degil. Rakam belgede dort yerde
   yaziyor (§4.1, §4.2, §13.3 turetim, §13.3 esik) ve tehlike tam olarak
   BIRININ kaymasi. Ilk yazdigim hali includes() ile bakiyordu; birini
   3.900 yapip denedim ve test yesil kaldi -- digerleri hala 3.497'ydi. */
test("Solana emisyon rakami belgede DORT yerde de modeldeki deger", () => {
  const v = grouped(PARAMS.carbon.solanaAnnualTonnes); // "3,497"
  const hits = doc.split(v).length - 1;
  assert.ok(hits >= 4, "belgede " + v + " yalnizca " + hits + " yerde; 4 olmali");
});

test("olcumun tarihi ve kaynagi belgede - etiketsiz sayi birakmiyoruz", () => {
  assert.ok(doc.includes("4 September 2024"), "olcum tarihi belgede yok");
  assert.ok(doc.includes("8,755 MWh"), "turetimin girdisi belgede yok");
  assert.ok(doc.includes("399 g CO₂/kWh"), "turetimin katsayisi belgede yok");
});

/* Eski rakam 8.786 t idi. §13.3 onu tarihli bir "onceki rakam" olarak
   anmali -- ama baska hicbir yerde guncel rakam gibi durmamali. */
test("eski 8.786 rakami yalnizca tarihli tarihce olarak geciyor", () => {
  const hits = doc.split("8,786").length - 1;
  assert.equal(hits, 1, "8,786 " + hits + " yerde geciyor; yalniz 1 olmali");
  const idx = doc.indexOf("8,786");
  const around = doc.slice(idx - 220, idx + 60);
  assert.ok(
    around.includes("previous figure") && around.includes("December 2023"),
    "8,786 gectigi yerde 'Foundation'in onceki rakami' diye isaretlenmemis",
  );
});

// -------------------------------------------------- karbon-negatif esigi

test("karbon-negatif agac sayisi belgede UC yerde de modelinkiyle ayni", () => {
  const asWritten = grouped(Math.round(carbonNegativeTrees() / 1000) * 1000); // "199,000"
  const hits = doc.split(asWritten).length - 1;
  assert.ok(hits >= 3, "belgede " + asWritten + " yalnizca " + hits + " yerde; 3 olmali");
});

/* Ayni hesap belgede iki yerde yaziyor (§8.4 ve §13.3). Ayni cikmali --
   eskiden 90.000 ve 500.000 diye ayriydilar. */
test("§8.4 ve §13.3 ayni agac sayisini soyluyor", () => {
  const asWritten = grouped(Math.round(carbonNegativeTrees() / 1000) * 1000);
  const hits = doc.split(asWritten).length - 1;
  assert.ok(hits >= 2, asWritten + " yalnizca " + hits + " yerde; iki bolumde de olmali");
});

/* Rakam sinirina bakiliyor, alt dizgeye degil: "2,500,000 trees" icinde
   "500,000 trees" geciyor ve duz includes() bunu eski hata sanip oturuyordu. */
test("eski 90.000 ve 500.000 agac rakamlari geri gelmedi", () => {
  assert.ok(!/(?<![\d,])90,000 trees/.test(doc), "§8.4'teki eski 90.000 geri gelmis");
  assert.ok(!/(?<![\d,])500,000 trees/.test(doc), "eski 500.000 geri gelmis");
});

// ------------------------------------------------------- §13 tablosu

/* §13.1 "rakamlar indirimi tasiyor" diyordu ama tablo brut carpimdi.
   Artik iki sutun var; ikisi de modelden dogrulanıyor. */
test("§13 tablosundaki indirimli emilim degerleri modelle ayni", () => {
  for (const trees of [25_000, 250_000, 2_500_000, 10_000_000]) {
    const t = absorptionTonnes(trees, true);
    const v = grouped(t);
    assert.ok(doc.includes(v), trees + " agac icin indirimli " + v + " t belgede yok");
  }
});

test("mortalite ve agac basi emilim belgede modeldekiyle ayni", () => {
  assert.ok(doc.includes(MEASUREMENTS.kgPerTreePerYear.value + " kg CO₂ per mature tree"));
  assert.ok(doc.includes(PARAMS.carbon.mortality * 100 + "% mortality"));
});

// ------------------------------------------------------- semboller

test("sembol tablosu belgeye gomulmus", () => {
  assert.ok(doc.includes("# Appendix A. Symbol Reference"), "Ek A yok");
  for (const sym of ["μ", "σ(t)", "E₀", "n_new", "N_owned"]) {
    assert.ok(doc.includes("**" + sym + "**"), sym + " Ek A'da yok");
  }
});

/* m hem kilit carpani hem dikim payiydi, komsu bolumlerde. */
test("m cakismasi belgeye geri donmedi", () => {
  assert.ok(!doc.includes("m(t) = min"), "m(t) formulu geri gelmis");
  assert.ok(!/where \*\*t\*\* is years since launch, \*\*m₀/.test(doc), "m₀ geri gelmis");
  assert.ok(doc.includes("σ(t) = min"), "σ(t) formulu yok");
  assert.ok(doc.includes("w = s × μ"), "μ formulu yok");
});

test("her sembolun Ek A satiri belgede", () => {
  for (const row of symbolTable()) {
    assert.ok(doc.includes("| **" + row.symbol + "** |"), row.symbol + " satiri Ek A'da yok");
  }
});

// ------------------------------------------------------- fiyat / getiri

test("bir agacin SAPN karsiligi belgede yaziyor - A4'un kok nedeni", () => {
  assert.ok(
    doc.includes("**p = " + sapnPerTree() + " SAPN**"),
    "p acikca yazilmamis; yazilmadigi icin uc yerde yanlis hesaplanmisti",
  );
});

test("etiket sozlugu belgede tanimli", () => {
  for (const label of ["covenant", "parameter", "measured", "assumed", "computed"]) {
    assert.ok(doc.includes("**" + label + "** —"), label + " etiketi tanimlanmamis");
  }
});

// ------------------------------------------------- A5: fiyat acigi

/* §8.1.1 artik acigi ve kapanma esiklerini yaziyor. Bu sayilar modelden
   turuyor; belge elle degistirilirse ya da PARAMS kayarsa ikisi ayrisir. */
test("fiyatin dusmesi gereken maliyet esigi belgede modelinkiyle ayni", () => {
  const c = costAtWhichPriceMustFall();
  assert.ok(doc.includes("C = $" + c.toFixed(2)),
    "belgede C = $" + c.toFixed(2) + " gecmiyor");
});

test("saf SAPN alimindaki acik belgede yaziyor", () => {
  const half = PARAMS.price.treeUsd / 2;
  const cost = PARAMS.costCurve[0].costPerTree;
  assert.ok(doc.includes("$" + (cost - half).toFixed(2) + " shortfall"),
    "agac basi acik belgede yok");
  // basa bas maliyeti = fiyatin yarisi
  assert.ok(doc.includes("C = $" + half.toFixed(2)),
    "basa bas maliyeti belgede yok");
});

test("40M'in emisyon butcesi oldugu ayrica soyleniyor - A8", () => {
  assert.ok(doc.includes("emission budget"), "40M'in ne saydigi aciklanmamis");
  assert.ok(/cumulative amount distributed.{0,80}exceed 40,000,000/s.test(doc),
    "geri donusumun 40M'i asabildigi yazilmamis");
});
