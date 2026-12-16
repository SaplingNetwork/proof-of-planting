// needs: site
/**
 * Disariya verilen brieflerdeki sayilar modelle ayni mi.
 *
 * Bu dosyalar baska bir modele "olduğu gibi" veriliyor. Icindeki bir rakam
 * bayatlarsa, hata bizde kalmiyor: baskasi o rakamla akil yurutuyor ve geri
 * gelen analiz sessizce yanlis oluyor. Whitepaper'daki bayat sayiyi biri
 * fark edebilir; briefteki sayiyi fark edecek kimse yok.
 *
 * O yuzden brief, belgeden daha siki baglaniyor -- daha gevsek degil.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { PARAMS, MEASUREMENTS, carbonNegativeTrees } from "../src/tokenomics.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const brief = readFileSync(
  join(HERE, "..", "..", "Sapling Network", "KARBON-VE-YAKIM-BRIEF.md"), "utf8");

/* Brief Turkce ve sayilari Turkce biciminde yaziyor: binlik ayraci nokta,
   ondalik ayraci virgul. Test belgeye uydurulmuyor, bicimi dogru okuyor. */
const usd = (n: number) => "$" + Math.round(n).toLocaleString("de-DE");
const usdKurus = (n: number) => "$" + n.toFixed(2).replace(".", ",");

test("brief okunabiliyor - yol yanlissa digerleri sahte yesil olurdu", () => {
  assert.ok(brief.length > 4000, "brief beklenenden kisa: " + brief.length);
  assert.ok(brief.includes("## 4. SORU 1"), "birinci soru bulunamadi");
  assert.ok(brief.includes("## 5. SORU 2"), "ikinci soru bulunamadi");
});

test("dikim maliyeti toplami ve finansman acigi modelden", () => {
  const toplam = PARAMS.costCurve.reduce((a, r) => a + r.newTrees * r.costPerTree, 0);
  const satistan = 50_000 * PARAMS.sale.proceedsToPlanting;

  assert.ok(brief.includes(usd(toplam)),
    "toplam dikim maliyeti briefte yok: " + usd(toplam));
  assert.ok(brief.includes(usd(satistan)),
    "satistan dikime ayrilan briefte yok: " + usd(satistan));

  /* Acik, briefin ikinci sorusunun butun dayanagi. */
  assert.ok(brief.includes("$1,31 milyon") || brief.includes(usd(toplam - satistan)),
    "finansman acigi briefte yok");
});

test("faz tablosu modeldeki egriyle ayni", () => {
  for (const r of PARAMS.costCurve) {
    const maliyet = usd(r.newTrees * r.costPerTree);
    assert.ok(brief.includes(maliyet),
      r.phase + " faz maliyeti briefte yok: " + maliyet);
    assert.ok(brief.includes(r.cumulative.toLocaleString("de-DE")),
      r.phase + " kumulatif agac sayisi briefte yok");
  }
});

test("agac ekonomisi rakamlari modelden", () => {
  const P = PARAMS.price;
  const C = MEASUREMENTS.partnerCostUsd.value;
  const plan = PARAMS.costCurve[0].costPerTree;

  assert.ok(brief.includes(usdKurus(C)), "belgelenmis C briefte yok: " + usdKurus(C));
  assert.ok(brief.includes(usdKurus(plan)), "planlanan maliyet briefte yok: " + usdKurus(plan));
  assert.ok(brief.includes(usdKurus(P.maxMarginUsd)), "F briefte yok");
  assert.ok(brief.includes(usdKurus(P.treeUsd - plan - P.maxMarginUsd)),
    "C + F'yi asan fark briefte yok");
});

test("karbon rakamlari modelden", () => {
  const esik = Math.round(carbonNegativeTrees() / 1000) * 1000;
  assert.ok(brief.includes(esik.toLocaleString("de-DE")),
    "karbon-negatif esigi briefte yok: " + esik);
  assert.ok(brief.includes(PARAMS.carbon.solanaAnnualTonnes.toLocaleString("de-DE")),
    "Solana olcutu briefte yok");
  assert.ok(brief.includes(MEASUREMENTS.kgPerTreePerYear.value + " kg"),
    "agac basi emilim briefte yok");
});

test("emisyon ve tahsis modelden", () => {
  assert.ok(brief.includes(PARAMS.emission.total.toLocaleString("de-DE")),
    "emisyon toplami briefte yok");
  assert.ok(brief.includes(PARAMS.emission.years + " yıl"),
    "emisyon suresi briefte yok");
  for (const [ad, pay] of Object.entries(PARAMS.allocation)) {
    const miktar = (PARAMS.totalSupply * (pay as number)).toLocaleString("de-DE");
    assert.ok(brief.includes(miktar), ad + " tahsisi briefte yok: " + miktar);
  }
});

/**
 * Briefin en onemli cumlesi bir OLGU degil, bir kisit: olcmedigimiz seyi
 * satmayiz. Karbon kredisi karari buna dayaniyor ve brief onu bir sinir
 * olarak veriyor. Emilim bir gun olculurse bu kisit yeniden yazilmali.
 */
test("brief `assumed` etiketine dayanan kisiti tasiyor", () => {
  assert.ok(brief.includes("`assumed`"), "assumed etiketi briefte gecmiyor");
  assert.ok(brief.includes("Ölçmediğimiz hiçbir şeyi satmayız"),
    "briefin temel kisiti yazilmamis");
});
