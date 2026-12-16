// needs: site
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
  treeCost,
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
  const v = grouped(PARAMS.carbon.solanaAnnualTonnes); // "3,551"
  const hits = doc.split(v).length - 1;
  /* TAM esitlik. ">= 4" yaziyordu ve rakam bes yere cikinca test korlesti:
     birini bozdum, dordu kaldi, esik saglandi, test yesil yandi. Alt sinir
     bir bozulmayi yutar; tam sayi yutmaz. Mesru bir altinci gecis eklenirse
     bu sayi bilerek guncellensin -- sessizce degil. */
  assert.equal(hits, 5, "belgede " + v + " " + hits + " yerde; 5 olmali");
});

test("olcumun tarihi ve kaynagi belgede - etiketsiz sayi birakmiyoruz", () => {
  assert.ok(doc.includes("4 September 2024"), "olcum tarihi belgede yok");
  assert.ok(doc.includes("8,755 MWh"), "turetimin girdisi belgede yok");
  assert.ok(doc.includes("406 g CO₂/kWh"), "turetimin katsayisi belgede yok");
  assert.ok(doc.includes("2,671 tCO₂"),
    "Foundation'in kendi yayimladigi rakam belgede gecmiyor - yuksegini almak, digerini gizlemek degil");
});

/* Eski rakam 8.786 t idi. §13.3 onu tarihli bir "onceki rakam" olarak
   anmali -- ama baska hicbir yerde guncel rakam gibi durmamali. */
test("eski 8.786 rakami her gectigi yerde Aralik 2023'e bagli", () => {
  /* Adedi sabitlemiyoruz. Onemli olan kac kez gectigi degil, hicbirinin
     GUNCEL rakam gibi durmamasi -- her gecisin cevresinde "December 2023"
     araniyor. Onceki hali adedi 1'e sabitliyordu ve turetim paragrafina
     ikinci, tamamen mesru bir tarihce cumlesi eklenince kirmizi yandi. */
  let idx = doc.indexOf("8,786");
  let n = 0;
  assert.ok(idx >= 0, "8,786 belgede hic gecmiyor; tarihce silinmis olmali");
  while (idx >= 0) {
    const around = doc.slice(Math.max(0, idx - 260), idx + 80);
    assert.ok(
      around.includes("December 2023"),
      "8,786'nin " + (n + 1) + ". gecisi Aralik 2023'e baglanmamis: " + around.slice(-150),
    );
    n++;
    idx = doc.indexOf("8,786", idx + 1);
  }
});

/* Kural C: olcut iki rakamin YUKSEGI. Tehlike ilerde birinin -- bizim de --
   sessizce dusuk olani secmesi; cita boyle asagi ceker. */
test("olcut her zaman iki rakamin yuksegi", () => {
  const pub = MEASUREMENTS.solanaPublishedTonnes.value;
  const der = MEASUREMENTS.solanaDerivedTonnes.value;
  assert.equal(PARAMS.carbon.solanaAnnualTonnes, Math.max(pub, der));
  assert.ok(PARAMS.carbon.solanaAnnualTonnes >= pub, "olcut yayimlanmis rakamin altina dustu");
  assert.ok(doc.includes("whichever is higher"), "kural belgede yazili degil");
});

// -------------------------------------------------- karbon-negatif esigi

test("karbon-negatif agac sayisi belgede UC yerde de modelinkiyle ayni", () => {
  const asWritten = grouped(Math.round(carbonNegativeTrees() / 1000) * 1000); // "202,000"
  const hits = doc.split(asWritten).length - 1;
  assert.equal(hits, 3, "belgede " + asWritten + " " + hits + " yerde; 3 olmali");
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

/**
 * Bu test eskiden ACIGI ariyordu: "$0.25 shortfall". Partner maliyeti $1,00
 * sanildigi surece dogruydu -- hazineye gelen $0,75, $1,00'lik maliyeti
 * karsilamiyordu. $1,00 olculmus degildi, tahmindi; ilk gercek fatura $0,39
 * cikti ve isaret dondu. Artik acik degil, F tavanini asan bir FAZLA var.
 *
 * Testin kendisi de yanlis tarafa bakiyordu: `cost - half` simdi negatif, yani
 * eski hali "$-0.36 shortfall" arardi ve hicbir zaman eslesemezdi. Bir olgu
 * degisince ona bagli testin de degismesi gerekiyor -- ama yesile boyayarak
 * degil, artik dogru olan iliskiyi olcerek.
 */
test("SAPN alimindaki fazla ve basa bas belgede yaziyor", () => {
  const half = PARAMS.price.treeUsd / 2;

  /* BELGELENMIS maliyet, planlanan degil. Ikisi 6 Eylul 2026'da ayrildi:
     costCurve[0] artik First Grove'un PLANI (EUR 0,50'lik tur, $0,58),
     partnerCostUsd ise odenmis tek faturanin olcumu ($0,39). §8.1.1'in bu
     paragrafi kuralin BUGUN nerede durdugunu anlatiyor, yani olcume bakar.
     Test once costCurve'u okuyordu ve plan degisir degismez kirmizi yandi --
     dogru davranis: iki sayinin ayni sey olmadigini fark ettirdi. */
  const cost = MEASUREMENTS.partnerCostUsd.value;

  /* Hazineye gelen pay maliyeti karsilayip uzerine kaliyor. */
  assert.ok(half > cost, "maliyet fiyatin yarisini gecti - belge acigi anlatmali");

  assert.ok(doc.includes("$" + (half - cost).toFixed(2) + " per tree"),
    "agac basi fazla belgede yok: $" + (half - cost).toFixed(2));

  /* Fazla, isletme marji tavanindan buyukse fiyat kuralca inmek zorunda. */
  assert.ok(half - cost > PARAMS.price.maxMarginUsd,
    "fazla artik F'nin altinda - §8.1.1'deki 'kural bugun bagliyor' iddiasi yeniden yazilmali");

  /* Saf SAPN aliminda basa bas fiyat = 2C. */
  assert.ok(doc.includes("2C = **$" + (2 * cost).toFixed(2) + "**"),
    "basa bas fiyati belgede yok: 2C = $" + (2 * cost).toFixed(2));
});

test("40M'in emisyon butcesi oldugu ayrica soyleniyor - A8", () => {
  assert.ok(doc.includes("emission budget"), "40M'in ne saydigi aciklanmamis");
  assert.ok(/cumulative amount distributed.{0,80}exceed 40,000,000/s.test(doc),
    "geri donusumun 40M'i asabildigi yazilmamis");
});

// ------------------------------------------------------------- kaynaklar

/* Ek B'nin ise yaramasi, metindeki her ust simgenin orada bir karsiligi
   olmasina bagli. Iki yon de onemli: numarasiz iddia kadar, iddiasiz
   numara da bozuk. Belge buyudukce elle takip edilemez. */
test("her ust simge Ek B'de ayni URL ile karsilaniyor", () => {
  const appendix = doc.slice(doc.indexOf("# Appendix B. Sources"));
  assert.ok(appendix.length > 500, "Ek B bulunamadi");

  const body = doc.slice(0, doc.indexOf("# Appendix B. Sources"));
  const used = new Map<number, string>();
  for (const m of body.matchAll(/\[\^(\d+)\]\(([^)]+)\)/g)) {
    used.set(Number(m[1]), m[2]);
  }
  assert.ok(used.size >= 10, "metinde yalnizca " + used.size + " kaynak isareti var");

  /* Kaydi regex KURMADAN buluyoruz. Ilk hali new RegExp("^\s*"...) idi ve
     JavaScript dizesinde "\s" yalnizca "s" demek -- desen hicbir seye
     uymadi, test kirmizi yandi. Satir islemiyle bu tuzak yok. */
  const lines = appendix.split("\n");
  const isEntryStart = (l: string) => /^\s*\d+\. /.test(l);
  for (const [n, url] of used) {
    const start = lines.findIndex((l) => l.trimStart().startsWith(n + ". "));
    assert.ok(start >= 0, "Ek B'de " + n + " numarali kayit yok");
    let end = start + 1;
    while (end < lines.length && !isEntryStart(lines[end])) end++;
    const entry = lines.slice(start, end).join("\n");
    assert.ok(entry.includes(url),
      n + " numarali kaynak metinde " + url + " gosteriyor ama Ek B'deki kayit ayni URL'yi tasimiyor");
  }

  // Yetim kayit: Ek B'de olup metinde hic kullanilmayan numara.
  for (const m of appendix.matchAll(/^(\d+)\. \*\*/gm)) {
    const n = Number(m[1]);
    assert.ok(used.has(n), "Ek B'deki " + n + ". kaynak metinde hic kullanilmiyor");
  }
});

test("kaynak numaralari 1'den baslayip bosluksuz gidiyor", () => {
  const body = doc.slice(0, doc.indexOf("# Appendix B. Sources"));
  const ns = [...new Set([...body.matchAll(/\[\^(\d+)\]/g)].map((m) => Number(m[1])))].sort(
    (a, b) => a - b,
  );
  assert.deepEqual(ns, Array.from({ length: ns.length }, (_, i) => i + 1),
    "numaralar bosluklu veya 1'den baslamiyor: " + ns.join(","));
});

/* Kanit modeli PARTI bazli: §9.2 "before/after photographs and tree counts",
   §1 "geotagged photographs, a partner certificate", §9.5 "batch record,
   geotagged photographs". Agac basina fotograf olcekte imkansiz -- 10 milyon
   agac hedefi var -- ve ucuncu taraf dikimlerde zaten elde edilemiyor.
   §13.3 bir sure tekil "A tree we funded, photographed" diyordu ve belgenin
   kendi modeliyle celisiyordu. Geri gelmesin. */
test("belge agac BASINA fotograf iddia etmiyor", () => {
  for (const claim of [
    "A tree we funded, photographed",
    "A tree is not finished when it is photographed",
    "photograph of every tree",
    "each tree is photographed",
  ]) {
    assert.ok(!doc.includes(claim), "agac bazli fotograf iddiasi geri geldi: " + claim);
  }
  // Parti bazli dil yerinde durmali.
  assert.ok(doc.includes("Before/after photographs and tree counts"),
    "§9.2'deki parti bazli kanit adimi kaybolmus");
  assert.ok(doc.includes("geotagged photographs, a partner certificate"),
    "§1'deki ucuncu taraf kanit zinciri kaybolmus");
});

/* Memo sozlugu belge ile kod arasinda paylasilan bir SOZLESME. Kodda bir tur
   ekleyip belgeye yazmamak -- ya da tersi -- entegrasyonu sessizce bozar:
   yukumluluk zincirde durur, mutabakat onu gormez. */
test("memo sozlugu belgede ve kodda ayni", () => {
  for (const memo of [
    "sapling:plant:v1",
    "sapling:stake:v1",
    "sapling:fee:v1",
    "sapling:corp:v1",
    "sapling:anchor:v1",
  ]) {
    assert.ok(doc.includes(memo), "memo turu belgede yok: " + memo);
  }
});

test("sponsorship ayrimi belgede yazili", () => {
  /* Satir kaydirmasina dayanikli: belge 100 sutunda sariliyor ve arayacagimiz
     cumle satir sonuna denk gelebilir. Ilk yazisinda "public counter" tam da
     boyle bolunmustu ve test, cumle yerinde dururken kirmizi yandi. */
  const flat = doc.replace(/\s+/g, " ");
  for (const phrase of [
    "cannot carry a planting date",
    "Sponsorships do not enter the public counter",
    "We cannot forget what we did not record",
  ]) {
    assert.ok(flat.includes(phrase), "belgede yok: " + phrase);
  }
});

/* §13.2 artik kademeyi tarif ediyor. Belgedeki kademe adlari ile koddaki
   EvidenceTier ayrisirsa, okuyucunun gordugu kural ile calisan kural farkli
   olur -- ve bu fark sessizdir. */
test("kademe adlari belgede ve kodda ayni", () => {
  const flat = doc.replace(/\s+/g, " ");
  for (const tier of ["witnessed", "documented", "allocated"]) {
    assert.ok(flat.includes("**" + tier + "**"),
      "kademe belgede tablo satiri olarak yok: " + tier);
  }
});

test("sayacin kademeleri toplamadigi belgede yazili", () => {
  const flat = doc.replace(/\s+/g, " ");
  /* Kural degisti: manset artik DIKILEN agac, uc kademe birden. Onceki hali
     "witnessed + documented" idi ve allocated toplama girmiyordu. Sifira yakin
     bir manset kademeleri de gorunmez yapiyordu -- kimse sifirin dokumunu
     okumuyor. Test eski cumleyi ariyordu ve degisiklikte kirmizi yandi. */
  assert.ok(flat.includes("The counter reports the grades, not a filtered total"),
    "sayacin kademeleri raporladigi soylenmiyor");
  assert.ok(flat.includes("The headline figure is trees planted"),
    "mansetin ne saydigi belgede yazmiyor");
  assert.ok(flat.includes("can only lower the grade, never raise it"),
    "elle girilen alanin yalnizca dusurebildigi belgede yazmiyor");
  assert.ok(flat.includes("Evidence is graded, not gated"),
    "kapi yerine kademe oldugu soylenmiyor");
});

/* Izleme maliyetinin marja orani belgede elle yaziliyordu ve kaymisti:
   "18%" ancak marj $0,25 olsaydi dogruydu, oysa F = $0,20 ve oran %22,5.
   Sayi artik modelden turuyor. */
test("izlemenin marja orani belgede modelinkiyle ayni", () => {
  const F = PARAMS.price.maxMarginUsd;
  const monitoring = treeCost().lines.find((l) => /Monitoring/.test(l.label))!.usd;
  const pct = Math.round((monitoring / F) * 100);
  assert.ok(doc.includes("roughly " + pct + "% of the margin"),
    "belgede 'roughly " + pct + "% of the margin' yok");
});
