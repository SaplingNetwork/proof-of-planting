import test from "node:test";
import assert from "node:assert/strict";
import {
  PARAMS, allocation, emissionConstant, emissionInYear, emissionSchedule,
  annualDecay, monthlyDecay, sapnPerTree, yieldCapPerTree, treeYieldEmission,
  yieldCapThreshold, priceCeiling, priceValidRange, costAtWhichPriceMustFall,
  treasuryPerTree, breakEvenUsdcShare,
  absorptionTonnes, carbonNegativeTrees, minPlantingShare, stakingOutcome,
  phaseFunding, circulatingAtTge,
  b2bPrice, treesFromStakingDiversion, forestFunding, treeYieldAtScale,
  MEASUREMENTS, measurementAgeDays, staleMeasurements,
  treeCost, sapnQuote,
  symbolTable, symbolTableMarkdown, PROVENANCE_NOTES,
} from "../src/tokenomics.ts";

/** Yuzde bazli yakinlik: buyuk sayilarda mutlak tolerans anlamsiz. */
function close(actual: number, expected: number, tolerance = 0.001) {
  const diff = Math.abs(actual - expected) / Math.abs(expected);
  assert.ok(
    diff <= tolerance,
    `${actual} ile ${expected} arasinda %${(diff * 100).toFixed(3)} fark var (izin: %${tolerance * 100})`,
  );
}

// ------------------------------------------------------------------ tahsis

test("tahsis paylari tam %100 eder", () => {
  const total = allocation().reduce((a, r) => a + r.share, 0);
  close(total, 1, 1e-12);
});

test("tahsis miktarlari tam toplam arzi eder", () => {
  const total = allocation().reduce((a, r) => a + r.amount, 0);
  close(total, PARAMS.totalSupply, 1e-12);
});

test("topluluk odul havuzu emisyon programinin toplamiyla ayni", () => {
  const community = allocation().find((r) => r.pool === "communityRewards")!;
  assert.equal(community.amount, PARAMS.emission.total);
});

// ----------------------------------------------------------------- emisyon

test("14 yillik emisyon tam olarak 40.000.000 eder", () => {
  const total = emissionSchedule().reduce((a, r) => a + r.emission, 0);
  close(total, PARAMS.emission.total, 1e-9);
});

test("her yil kumulatif + kalan = 40.000.000", () => {
  for (const r of emissionSchedule()) {
    close(r.cumulative + r.remaining, PARAMS.emission.total, 1e-9);
  }
});

test("emisyon her dort yilda tam olarak yarilaniyor", () => {
  const y1 = emissionInYear(1);
  const y5 = emissionInYear(5);
  close(y5 / y1, 0.5, 1e-9);
});

test("emisyon her yil bir oncekinden dusuk", () => {
  const rows = emissionSchedule();
  for (let i = 1; i < rows.length; i++) {
    assert.ok(rows[i].emission < rows[i - 1].emission,
      `yil ${rows[i].year} yil ${rows[i - 1].year}'ten dusuk olmali`);
  }
});

test("E0 turetilmis deger, belgenin verdigi ~7.603.900 ile ortusuyor", () => {
  close(emissionConstant(), 7_603_900, 0.001);
});

test("yillik dusus yaklasik %16", () => {
  close(annualDecay(), 0.159, 0.01);
});

test("aylik dusus yaklasik %1,4", () => {
  close(monthlyDecay(), 0.0143, 0.02);
});

/* Belgedeki §6.2 tablosu -- denetimlerin dogru buldugu tek buyuk tablo.
   Model onu yeniden uretemiyorsa model yanlistir. */
test("yayimlanmis emisyon tablosunu yeniden uretiyor", () => {
  const published: Record<number, number> = {
    1: 6_981_200, 2: 5_870_466, 3: 4_936_454,
    5: 3_490_600, 7: 2_468_227, 10: 1_467_617, 14: 733_808,
  };
  for (const [year, value] of Object.entries(published)) {
    close(emissionInYear(Number(year)), value, 0.001);
  }
});

// ------------------------------------------------------------ agac getirisi

test("agac basina SAPN, fiyatlardan turetiliyor: 1,50 / 0,01 = 150", () => {
  assert.equal(sapnPerTree(0.01, 1.50), 150);
});

test("SAPN fiyati sifir olamaz - bolen", () => {
  assert.throws(() => sapnPerTree(0, 1.50), RangeError);
});

test("yillik tavan agac basina 15 SAPN (%10 x 150)", () => {
  assert.equal(yieldCapPerTree(0.01, 1.50), 15);
});

/* Whitepaper'in uc yerinde 15 yerine 1,5 ve 150 yerine 15 kullanilmis.
   Bu test o hatanin geri gelmesini engelliyor. */
test("tavan 1,5 SAPN DEGIL - belgedeki hatanin nobetcisi", () => {
  assert.notEqual(yieldCapPerTree(0.01, 1.50), 1.5);
});

test("1. yil agac getirisi emisyonu = emisyonun %25'i", () => {
  close(treeYieldEmission(1), emissionInYear(1) * 0.25, 1e-12);
});

test("getiri tavani esigi ~116.000 agac, 1,4 milyon degil", () => {
  const n = yieldCapThreshold(1, 0.01, 1.50);
  close(n, 116_353, 0.01);
  assert.ok(n < 200_000, "esik 1,4 milyona yakin olamaz");
});

test("esik her yil dusuyor - emisyon dustugu icin", () => {
  assert.ok(yieldCapThreshold(10) < yieldCapThreshold(1));
});

test("esik Faz 2 araligina dusuyor, uzak gelecege degil", () => {
  const n = yieldCapThreshold(1, 0.01, 1.50);
  assert.ok(n > 25_000 && n < 250_000, `esik ${n} Faz 1-2 arasinda olmali`);
});

// -------------------------------------------------------------- fiyat kurali

test("fiyat tavani 2C + 2F", () => {
  assert.equal(priceCeiling(1.00), 2.40);
  assert.equal(priceCeiling(0.35), 1.10);
});

test("mevcut fiyat First Grove maliyetinde kuralin tavaninin altinda", () => {
  assert.ok(PARAMS.price.treeUsd <= priceCeiling(1.00));
});

/* Kural saglaniyor ama hazine yine de zarar ediyor: kural fiyatin tavanini
   koyuyor, tabanini degil. Denetimin P0-5 bulgusu. */
test("saf SAPN aliminda hazineye ulasan tutar maliyeti karsilamiyor", () => {
  const treasury = treasuryPerTree(0);
  assert.equal(treasury, 0.75);
  assert.ok(treasury < 1.00, "First Grove maliyeti $1,00 - acik var");
});

test("saf USDC aliminda tam deger hazineye ulasiyor", () => {
  assert.equal(treasuryPerTree(1), 1.50);
});

test("basa bas icin gereken USDC payi ~%33", () => {
  close(breakEvenUsdcShare(1.00), 1 / 3, 0.01);
});

test("maliyet 0,75'in altina dusunce saf SAPN de yetiyor", () => {
  assert.ok(breakEvenUsdcShare(0.60) <= 0);
});

// ------------------------------------------------------------------ karbon

test("emilim indirimli ve indirimsiz farkli", () => {
  assert.equal(absorptionTonnes(250_000, false), 5_500);
  assert.equal(absorptionTonnes(250_000, true), 4_400);
});

/* Belgedeki tablo indirimsiz degerleri tasiyor ama metni indirimli
   oldugunu soyluyor. Test iki sutunun ayri olmasini zorunlu kiliyor. */
test("yayimlanmis tablo indirimsiz sutunla ortusuyor - celiskinin kaniti", () => {
  const published: Array<[number, number]> = [
    [1_000, 22], [25_000, 550], [250_000, 5_500],
    [2_500_000, 55_000], [10_000_000, 220_000],
  ];
  for (const [trees, value] of published) {
    close(absorptionTonnes(trees, false), value, 1e-9);
    assert.notEqual(absorptionTonnes(trees, true), value);
  }
});

/* Esik, Solana'nin BRUT emisyonuna bagli ve o olcum guncellendi.
   Belge hala Aralik 2023 rakamini (8.786 t) kullaniyor ve 500.000 agac
   diyor. Eylul 2024 raporundaki enerjiden turetilen brut 3.497 t, yani
   esik ~202.000. Bu test o guncellemenin sonuca tasindigini dogruluyor. */
test("carbon-negative esigi guncel olcumden ~202.000 agac", () => {
  close(carbonNegativeTrees(), 201_761, 0.01);
});

test("esik belgedeki 500.000'den kucuk - olcum guncellendi", () => {
  assert.ok(carbonNegativeTrees() < 400_000,
    "eski 8.786 t tabani hala kullaniliyorsa bu test kalir");
});

test("esik 90.000 DEGIL - §8.4'teki hatanin nobetcisi", () => {
  assert.ok(carbonNegativeTrees() > 150_000);
});

test("esik Faz 1 ile Faz 2 arasina dusuyor, Faz 3'e degil", () => {
  const n = carbonNegativeTrees();
  assert.ok(n > 25_000 && n < 250_000, `${Math.round(n)} agac Faz 1-2 arasinda olmali`);
});

// ------------------------------------------------------------------ olcumler

test("her olcumun tarihi ve kaynagi var", () => {
  for (const [key, m] of Object.entries(MEASUREMENTS)) {
    assert.ok(m.asOf && /^\d{4}-\d{2}-\d{2}$/.test(m.asOf), `${key}: gecerli tarih yok`);
    assert.ok(m.source && m.source.length > 10, `${key}: kaynak yok`);
  }
});

test("turetilmis olcumler turetimini aciklıyor", () => {
  const m = MEASUREMENTS.solanaDerivedTonnes;
  assert.ok(m.derivation && m.derivation.includes("MWh"),
    "brut emisyon enerjiden turetiliyor, turetim yazili olmali");
});

test("olcum yasi hesaplaniyor", () => {
  const d = measurementAgeDays(MEASUREMENTS.solanaDerivedTonnes, new Date("2026-08-29"));
  assert.ok(d > 700 && d < 750, `${d} gun`);
});

/* Bu test kasitli olarak kaliyor: Solana olcumu bir yildan eski ve bu
   goruluyor olmali. Foundation yeni rapor yayimlayip biz guncelledigimizde
   listeden dusecek. */
test("bir yildan eski olcumler tespit ediliyor", () => {
  const stale = staleMeasurements(365, new Date("2026-08-29"));
  assert.ok(stale.some((x) => x.key === "solanaDerivedTonnes"),
    "Solana emisyon olcumu Eylul 2024'ten, eski olarak isaretlenmeli");
});

// ----------------------------------------------------------------- staking

test("asgari dikim payi formulden tabloyu uretiyor", () => {
  for (const y of [1, 2, 3, 4]) assert.equal(minPlantingShare(y), 0.10);
  for (const y of [5, 6, 7, 8]) assert.equal(minPlantingShare(y), 0.15);
  for (const y of [9, 12, 20]) assert.equal(minPlantingShare(y), 0.20);
});

test("staking ornegi: 100.000 SAPN, 12 ay kilit, 1. yil", () => {
  const o = stakingOutcome(100_000, "Sapling Locked 12m", 1, 0.01, 1.50);
  assert.equal(o.earnedSapn, 14_000);
  assert.equal(o.liquidSapn, 12_600);
  assert.equal(o.divertedSapn, 1_400);
  close(o.treesFunded, 9.333, 0.001);
});

/* Belge bu ornekte 93 fidan diyor. Tam 10 kat sapma, kok neden 15/150. */
test("ornek 93 fidan DEGIL - belgedeki hatanin nobetcisi", () => {
  const o = stakingOutcome(100_000, "Sapling Locked 12m", 1, 0.01, 1.50);
  assert.ok(o.treesFunded < 10, `${o.treesFunded} fidan, 93 degil`);
});

test("dikim payi yukseldikce ayni yatirim daha cok fidan aliyor", () => {
  const y1 = stakingOutcome(100_000, "Sapling Locked 12m", 1);
  const y9 = stakingOutcome(100_000, "Sapling Locked 12m", 9);
  assert.ok(y9.treesFunded > y1.treesFunded);
});

test("bilinmeyen katman hata veriyor - sessizce varsayilana dusmuyor", () => {
  assert.throws(() => stakingOutcome(1000, "yok boyle bir katman"), RangeError);
});

// ------------------------------------------------------- olceklenebilirlik

test("Faz 1 ve 2 SAPN ile finanse edilebilir, Faz 3 ve 4 edilemez", () => {
  const rows = phaseFunding(0.01, 1.50);
  const by = (p: string) => rows.find((r) => r.phase === p)!;
  assert.equal(by("Phase 1").fundable, true);
  assert.equal(by("Phase 2").fundable, true);
  assert.equal(by("Phase 3").fundable, false);
  assert.equal(by("Phase 4").fundable, false);
});

test("Faz 3 toplam arzin ~3,75 katini istiyor", () => {
  const p3 = phaseFunding(0.01, 1.50).find((r) => r.phase === "Phase 3")!;
  close(p3.shareOfSupply, 3.75, 0.001);
});

test("SAPN degerlenince fazlar finanse edilebilir hale geliyor", () => {
  const at1usd = phaseFunding(1.00, 1.50).find((r) => r.phase === "Phase 4")!;
  assert.equal(at1usd.fundable, true);
});

test("TGE'de dolasim toplam arzin ~%2,75'i", () => {
  close(circulatingAtTge() / PARAMS.totalSupply, 0.0275, 0.001);
});

test("TGE'de kilitli likidite, acilan token degerini asiyor", () => {
  const raise = PARAMS.sale.tokensOffered * PARAMS.price.sapnUsd;
  const liquidityUsd = raise * PARAMS.sale.proceedsToLiquidity;
  const unlockedUsd = PARAMS.sale.tokensOffered * PARAMS.sale.tgeUnlockShare * PARAMS.price.sapnUsd;
  assert.ok(liquidityUsd > unlockedUsd, `${liquidityUsd} > ${unlockedUsd} olmali`);
});

/* Fiyat iki yonden sikisiyor: kural bir tavan koyuyor, geri donusum bir
   taban dayatiyor, ve aralik maliyet dustukce asagi kayiyor. */
test("fiyat araligi maliyetle birlikte asagi kayiyor", () => {
  const fg = priceValidRange(1.00);
  const p2 = priceValidRange(0.35);
  assert.ok(p2.ceiling < fg.floor,
    `Faz 2 tavani (${p2.ceiling}) First Grove tabaninin (${fg.floor}) altinda olmali`);
});

test("bugunku $1,50 First Grove'da tabanin altinda", () => {
  assert.ok(PARAMS.price.treeUsd < priceValidRange(1.00).floor);
});

test("bugunku $1,50 Faz 2 maliyetinde tavanin ustunde", () => {
  assert.ok(PARAMS.price.treeUsd > priceValidRange(0.35).ceiling);
});

test("fiyatin dusmesi gereken maliyet esigi $0,55", () => {
  close(costAtWhichPriceMustFall(1.50), 0.55, 1e-9);
});

test("esik Faz 1 ($0,60) ile Faz 2 ($0,35) arasina dusuyor", () => {
  const c = costAtWhichPriceMustFall(1.50);
  assert.ok(c < 0.60 && c > 0.35, `${c} Faz 1 ile Faz 2 arasinda olmali`);
});

// ============================================================ dayaniklilik

test("kurumsal fiyat kademeleri hacme gore dusuyor", () => {
  assert.equal(b2bPrice(500), 1.50);
  assert.equal(b2bPrice(5_000), 1.10);
  assert.equal(b2bPrice(50_000), 0.90);
  assert.equal(b2bPrice(500_000), 0.70);
});

/* §8.5'in en ust kademesi, Faz 3 maliyetinde kuralin tavanina tam esit:
   2(0.15) + 2(0.20) = 0.70. Tesadüf mu tasarim mi bilinmiyor ama tutuyor. */
test("en ust kurumsal kademe Faz 3 maliyetinde kural tavanina esit", () => {
  close(b2bPrice(500_000), priceCeiling(0.15), 1e-9);
});

test("staking cevrimi 14 yilda 30 binden az agac finanse ediyor", () => {
  const { total } = treesFromStakingDiversion();
  assert.ok(total < 30_000, `${Math.round(total)} agac`);
  assert.ok(total > 20_000, `${Math.round(total)} agac`);
});

/* Belgenin manset ozelliklerinden biri "her staker bir dikicidir". Bu test
   o mekanizmanin buyuklugunu kayit altina aliyor: ormanin binde ikisi. */
test("staking cevrimi hedefin %1'inden azini karsiliyor", () => {
  const f = forestFunding(10_000_000);
  assert.ok(f.fromStakingDiversionTrees / f.targetTrees < 0.01);
});

test("hedefin ezici cogunlugu satistan gelmek zorunda", () => {
  const f = forestFunding(10_000_000);
  assert.ok(f.remainingShare > 0.99);
});

test("10M agac icin gereken kurumsal ciro milyonlarca dolar", () => {
  const f = forestFunding(10_000_000);
  assert.ok(f.b2bRevenueNeededUsd > 5_000_000, `$${Math.round(f.b2bRevenueNeededUsd)}`);
});

test("agac getirisi olcekle cokuyor - tavan sadece kucuk ormanda bagliyor", () => {
  const kucuk = treeYieldAtScale(1, 1_000);
  const buyuk = treeYieldAtScale(14, 10_000_000);
  assert.equal(kucuk.capBinding, true);
  assert.equal(buyuk.capBinding, false);
  assert.ok(buyuk.sapnPerYear < kucuk.sapnPerYear / 100);
});

test("hedef olcekte agac basina yillik getiri bir sentin altinda", () => {
  const y = treeYieldAtScale(14, 10_000_000);
  assert.ok(y.usdPerYear < 0.01, `$${y.usdPerYear.toFixed(4)}`);
});

// ============================================== bir fidan ne ediyor (dokum)

test("dolar dokumu maliyeti ve marji ayri gosteriyor", () => {
  const c = treeCost(1.00, "First Grove");
  const toplam = c.lines.reduce((s, l) => s + l.usd, 0);
  close(toplam, c.costPlusMaxMarginUsd, 1e-9);
  assert.equal(c.costPlusMaxMarginUsd, 1.20);
});

/* F bir tavan, bir ihtiyac degil. Zorunlu olan yalnizca dikim maliyeti;
   ikisini karistirmak acigi oldugundan buyuk gosterir. */
test("zorunlu maliyet marji icermiyor", () => {
  const c = treeCost(1.00);
  assert.equal(c.mustCoverUsd, 1.00);
  assert.ok(c.mustCoverUsd < c.costPlusMaxMarginUsd);
});

test("fiyat tabani zorunlu maliyetten turetiliyor, marjdan degil", () => {
  const c = treeCost(1.00);
  assert.equal(c.priceFloorUsd, 2 * c.mustCoverUsd);
});

test("izleme marjin icinden cikiyor, ustune degil", () => {
  const c = treeCost(1.00);
  const izleme = c.lines.find((l) => l.label.includes("Monitoring"))!;
  const ops = c.lines.find((l) => l.label.includes("operations"))!;
  close(izleme.usd + ops.usd, PARAMS.price.maxMarginUsd, 1e-9);
});

test("fiyat araligi dokumden turetiliyor", () => {
  const c = treeCost(0.35);
  assert.equal(c.priceFloorUsd, 0.70);
  close(c.priceCeilingUsd, 1.10, 1e-9);
});

/* Kullanicinin onerisi: 1 fidan $2, SAPN $0,25 ise yaninda ~8 SAPN. */
test("SAPN karsiligi anlik kurdan hesaplaniyor", () => {
  const q = sapnQuote(2.00, 0.25);
  assert.equal(q.sapn, 8);
  assert.equal(q.basis, "market");
});

test("piyasa fiyati yoksa satis fiyati referans aliniyor ve boyle soyleniyor", () => {
  const q = sapnQuote(1.50, null);
  assert.equal(q.sapn, 150);
  assert.equal(q.basis, "sale-price");
  assert.ok(q.note.includes("not yet trading"));
});

test("sifir ya da negatif kur piyasa sayilmiyor - uydurma kur yok", () => {
  for (const bad of [0, -1, NaN]) {
    assert.equal(sapnQuote(1.50, bad).basis, "sale-price");
  }
});

test("SAPN degerlendikce ayni fidan daha az SAPN ediyor", () => {
  const ucuz = sapnQuote(1.50, 0.01).sapn!;
  const pahali = sapnQuote(1.50, 1.00).sapn!;
  assert.ok(pahali < ucuz);
  assert.equal(ucuz / pahali, 100);
});

// ============================================================ sembol tablosu

test("her sembolun anlami, birimi ve statusu var", () => {
  for (const s of symbolTable()) {
    assert.ok(s.meaning.length > 10, s.symbol + ": anlam yok");
    assert.ok(s.unit.length > 0, s.symbol + ": birim yok");
    assert.ok(s.section.length > 0, s.symbol + ": bolum yok");
  }
});

test("sembol tablosunda tekrar eden sembol yok - cakisma nobetcisi", () => {
  const syms = symbolTable().map((s) => s.symbol);
  const dup = syms.filter((x, i) => syms.indexOf(x) !== i);
  assert.equal(new Set(syms).size, syms.length, "ayni sembol iki kez: " + dup.join(", "));
});

/* Belgede m hem kilit carpani hem dikim payiydi. Yeniden adlandirildi. */
test("m cakismasi giderildi: kilit carpani mu, dikim payi sigma", () => {
  const syms = symbolTable().map((s) => s.symbol);
  assert.ok(syms.includes("μ"), "kilit carpani μ olmali");
  assert.ok(syms.includes("σ(t)"), "dikim payi σ olmali");
  assert.ok(!syms.includes("m"), "yalin m artik kullanilmamali");
  assert.ok(!syms.includes("m(t)"), "m(t) artik kullanilmamali");
});

test("E0 artik bir degere sahip - belgede tanimsizdi", () => {
  const e0 = symbolTable().find((s) => s.symbol === "E₀");
  assert.ok(e0, "E0 tabloda olmali");
  assert.ok(e0.value && e0.value.startsWith("7,6"), "E0 degeri: " + e0.value);
});

test("y, n_new, N_owned ve w tanimli - belgede adlandirilmamislardi", () => {
  const syms = symbolTable().map((s) => s.symbol);
  for (const s of ["y", "n_new", "N_owned", "w"]) {
    assert.ok(syms.includes(s), s + " tanimli olmali");
  }
});

test("her kullanilan statusun okura aciklamasi var", () => {
  for (const p of new Set(symbolTable().map((s) => s.provenance))) {
    assert.ok(PROVENANCE_NOTES[p], p + " icin aciklama yok");
  }
});

/* Tablo belgedeki yazimin aynisini gostermeli. ASCII karsiliklar (mu, E0)
   bir sure tabloda duruyordu; belgede μ ve E₀ yaziyordu, yani tabloda
   arayan okur bulamiyordu. */
test("sembol adlarinda ASCII karsilik kalmadi", () => {
  const syms = symbolTable().map((s) => s.symbol);
  for (const bad of ["mu", "sigma(t)", "sigma0", "sigma_max", "Delta", "E0", "Et", "Sw"]) {
    assert.ok(!syms.includes(bad), bad + " yerine belgedeki karakter kullanilmali");
  }
});

test("markdown tablosu her sembol icin bir satir uretiyor", () => {
  const md = symbolTableMarkdown().split("\n");
  assert.equal(md.length, symbolTable().length + 2);
  assert.ok(md[0].includes("Status"));
});

/* Tablodaki degerler formullerle AYNI kaynaktan gelmeli; elle yazilmis
   bir deger tablonun butun anlamini kaldirir. */
test("tablodaki p degeri modelin urettigi p ile ayni", () => {
  const row = symbolTable().find((s) => s.symbol === "p");
  assert.ok(row.value.startsWith(String(sapnPerTree())), "p: " + row.value);
});
