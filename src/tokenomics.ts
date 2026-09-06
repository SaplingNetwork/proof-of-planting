/**
 * SAPN tokenomiginin hesaplanan modeli.
 *
 * NEDEN VAR
 * ---------
 * Whitepaper'daki sayilar elle yazilmisti ve birbirinden koptu: agac basina
 * SAPN tabani uc yerde 150 yerine 15 kullanildi, mortalite indirimi metinde
 * "uygulandi" denip tabloda uygulanmadi, Solana'yi notrlemek icin gereken
 * agac sayisi bir yerde 90.000, baska yerde 500.000 yazdi. Uc denetim de
 * ayni sinifta hatalar buldu.
 *
 * Elle duzeltmek altı ay sonra ayni yere getirir. Bunun yerine her sayi
 * burada bir formulden uretiliyor ve testler tutarliligi dogruluyor. Belgeye
 * giren rakam buradan cikacak; elle yazilan bir sayi artik testi kirar.
 *
 * KAYNAK
 * ------
 * Bolum numaralari whitepaper-v2.md'ye ait. Parametreler yayimlanmis
 * degerler; ciktilar hesaplanandir. Ikisini karistirmamak icin parametreler
 * PARAMS altinda toplu duruyor.
 */

/**
 * UC KATMAN
 * ---------
 * Sabit ile dinamik ayrimi yeterli degil; uc ayri sey var ve karistirmak
 * pahali:
 *
 *   COVENANTS     Alicilara verilen soz. Degistirmek tokeni degersiz kilar.
 *                 Arz, tahsis, emisyon egrisi, getiri tavani, dikim payi.
 *                 Bunlari degistiren bir commit testleri kirmali ve
 *                 gorulmeli -- sessizce gecmemeli.
 *
 *   PARAMETERS    Yayimlanmis ama ayarlanabilir. Kurali ve ilan suresi
 *                 belgede yazili. Fidan fiyati, marj tavani, maliyet egrisi.
 *
 *   MEASUREMENTS  Gercek dunyadan olculen. Guncellenmeli, ve her birinin
 *                 tarihi ve kaynagi olmali. Tarihi olmayan bir olcum,
 *                 sabit sanilir ve eskir -- Solana'nin emisyon rakaminda
 *                 tam olarak bu oldu: Aralik 2023 verisi 2026 belgesinde
 *                 duruyor, Foundation o tarihten sonra rapor yayimladi.
 *
 * PARAMS ucunun birlesimi; mevcut cagrilar bozulmasin diye duruyor.
 */

/** Olculen bir deger: tarihi ve kaynagi olmadan kabul edilmiyor. */
export interface Measurement<T = number> {
  value: T;
  /** Olcumun ait oldugu tarih (yayin tarihi, ISO). */
  asOf: string;
  source: string;
  /** Turetilmisse nasil turetildigi. Ham veri degilse zorunlu. */
  derivation?: string;
}

/** §13 — gercek dunyadan olculen degerler. Hepsi tarihli. */
export const MEASUREMENTS = {
  /** Olgun agac basina yillik emilim. */
  kgPerTreePerYear: {
    value: 22,
    asOf: "2026-07-01",
    source: "Whitepaper §13.1 varsayimi; saha verisiyle degistirilmeli",
  } as Measurement,

  /** Fidan olum orani. Ilk partilerin gercek hayatta kalma orani olculunce degismeli. */
  mortality: {
    value: 0.20,
    asOf: "2026-07-01",
    source: "Whitepaper §13.1 varsayimi; §13'un kendisi 'survival is reported separately, as a measured rate' diyor",
  } as Measurement,

  /**
   * Foundation'in EN SON YAYIMLADIGI yillik rakam.
   *
   * Eylul 2024 raporu: "an estimated 2,671 tCO2 in 2024". Rapor bu tahminin
   * arkasindaki karbon yogunlugunu yayimlamiyor, dolayisiyla ayni rapordaki
   * 8.755 MWh ile nasil bagdastigi disaridan kontrol edilemez -- ortuk deger
   * 305 g/kWh cikiyor ve gerekcesi yok.
   */
  solanaPublishedTonnes: {
    value: 2_671,
    asOf: "2024-09-04",
    source: "Solana Foundation Energy Impact Report, Eylul 2024",
  } as Measurement,

  /**
   * Belgelenmis partner maliyeti -- §8.1.1'deki C.
   *
   * Bu sayi uzun sure $1,00 yaziyordu ve Ek A'da `measured` etiketi tasiyordu.
   * Olculmus degildi: tahmindi. Tek gercek fatura sudur ve bundan dusuktur.
   *
   * Fatura: Tree-Nation, 12 mangrov (Bruguiera gymnorhiza), toplam 4,00 EUR
   * = 0,3333 EUR/agac. ECB kuru 1 EUR = 1,1622 USD (4 Eylul 2026; 5 Eylul
   * cumartesi, ECB o gun kur yayimlamiyor). 0,3333 x 1,1622 = 0,3874.
   *
   * TEK fatura. Kural C'yi "onceki ceyregin belgelenmis agirlikli ortalamasi"
   * diye tanimliyor; 12 agac bir ceyrek degil. Ceyrek kapandiginda yeniden
   * hesaplanmali -- baska partner ve baska turler ortalamayi tasiyabilir.
   */
  partnerCostUsd: {
    value: 0.39,
    asOf: "2026-09-05",
    source: "Tree-Nation faturasi, 12 mangrov, 4,00 EUR; ECB 1 EUR = 1,1622 USD (2026-09-04)",
  } as Measurement,

  /**
   * Ayni raporun enerji rakamindan turetilen BRUT emisyon.
   *
   * Yogunluk Foundation'in kendi Aralik 2023 raporundaki IKI yayimlanmis
   * rakamdan cikiyor; bizim hicbir varsayimimiz girmiyor:
   *   4.392,9 tCO2e / 10.830,50 MWh (alti ay) = 405,6 g CO2/kWh
   */
  solanaDerivedTonnes: {
    value: 3_551,
    asOf: "2024-09-04",
    source: "Solana Foundation Energy Impact Report, Eylul 2024 (8.755 MWh/yil)",
    derivation:
      "8.755 MWh x 405,6 g CO2/kWh = 3.551 t. Yogunluk: Aralik 2023 Energy Use " +
      "Report, 4.392,9 tCO2e / 10.830,50 MWh (alti ay).",
  } as Measurement,
} as const;

/**
 * Kiyas olcutu: iki rakamin YUKSEGI.
 *
 * Neden brut: Sapling'in iddiasi "dogrudan dogrulanabilir emilim". Taban
 * Foundation'in kredi-sonrasi rakami olursa hedefimizin bir kismi tam da
 * §2.1'de elestirilen satin alinmis kredilerle karsilanmis olur.
 *
 * Neden yuksegi: cita kendi aritmetigimizle asagi cekilemesin diye. Foundation
 * turetmemizin ustunde bir rakam yayimlarsa olcut kendiliginden onlarinkine
 * yukselir. Ayni kural Aralik 2023'e uygulansaydi 8.786 t verirdi -- belgenin
 * o tarihte kullandigi rakam. Kural sonucu kurtarmak icin secilmedi.
 */
export function solanaBenchmarkTonnes(): number {
  return Math.max(
    MEASUREMENTS.solanaPublishedTonnes.value,
    MEASUREMENTS.solanaDerivedTonnes.value,
  );
}

/** Bir olcumun kac gundur guncellenmedigi. */
export function measurementAgeDays(m: Measurement, today = new Date()): number {
  return Math.floor((today.getTime() - new Date(m.asOf).getTime()) / 86_400_000);
}

/** Belirtilen gun sayisindan eski olcumler. */
export function staleMeasurements(maxAgeDays = 365, today = new Date()): Array<{ key: string; ageDays: number; m: Measurement }> {
  return Object.entries(MEASUREMENTS)
    .map(([key, m]) => ({ key, ageDays: measurementAgeDays(m as Measurement, today), m: m as Measurement }))
    .filter((x) => x.ageDays > maxAgeDays)
    .sort((a, b) => b.ageDays - a.ageDays);
}

/** Yayimlanmis parametreler. Burasi disinda hicbir yerde sabit sayi olmamali. */
export const PARAMS = {
  /** §5 — sabit arz, mint yetkisi kalici iptal. */
  totalSupply: 100_000_000,

  /** §6.1 — havuz paylari. Toplami 1 olmali (bkz. allocation()). */
  allocation: {
    communityRewards: 0.40,
    saleAndLiquidity: 0.20,
    reforestationTreasury: 0.15,
    teamAndAdvisors: 0.12,
    marketing: 0.08,
    strategicReserve: 0.05,
  },

  /** §6.2 — emisyon egrisi. E0 verilmiyor, bu iki kisittan turetiliyor. */
  emission: {
    years: 14,
    total: 40_000_000,
    /** Yarilanma periyodu (yil): E(t) = E0 x 2^(-t/halfLife). */
    halfLife: 4,
  },

  /** §9.3 — agac getirisi. */
  treeYield: {
    /** Emisyonun agac getirisine ayrilan payi. */
    shareOfEmission: 0.25,
    /** Getiri tavani: odenen SAPN'in yuzdesi, yillik. */
    cap: 0.10,
  },

  /** §7, §8.1.1 — fiyatlar. */
  price: {
    /** Fidan paketi, USD. Yayimlanmis parametre; pricing.json ile ayni olmali. */
    treeUsd: 1.50,
    /** §7 satis fiyati. Ornek hesaplarin referansi. */
    sapnUsd: 0.01,
    /** §8.1.1 — agac basina azami isletme marji. */
    maxMarginUsd: 0.20,
    /** §6.4 — SAPN odemesinin havuza donen payi. */
    sapnRecycledShare: 0.50,
  },

  /** §8.1 — maliyet egrisi. newTrees = o asamada dikilen yeni agac. */
  costCurve: [
    /* PLANLANAN maliyet, belgelenmis degil. 6 Eylul 2026 karari: First Grove
       EUR 0,50/agac bir turle dikiliyor (yillik 50 kg, mangrovun bes kati).
       EUR 0,50 x 1,1622 = 0,58. Belgelenmis maliyet ayri durur ve halen
       tek faturaya dayanir: MEASUREMENTS.partnerCostUsd = $0,39. Ikisini
       ayni yere yazmak, az once duzelttigimiz hatanin ters yonde tekrari
       olurdu -- plani olcum diye etiketlemek. */
    { phase: "First Grove", year: "2026", cumulative: 1_000, newTrees: 1_000, costPerTree: 0.58 },
    { phase: "Phase 1", year: "2027", cumulative: 25_000, newTrees: 24_000, costPerTree: 0.60 },
    { phase: "Phase 2", year: "2028-29", cumulative: 250_000, newTrees: 225_000, costPerTree: 0.35 },
    { phase: "Phase 3", year: "2030-32", cumulative: 2_500_000, newTrees: 2_250_000, costPerTree: 0.15 },
    { phase: "Phase 4", year: "2033-36", cumulative: 10_000_000, newTrees: 7_500_000, costPerTree: 0.12 },
  ],

  /** §13 — karbon. Degerler MEASUREMENTS'tan geliyor; burada kopya yok. */
  carbon: {
    kgPerTreePerYear: MEASUREMENTS.kgPerTreePerYear.value,
    mortality: MEASUREMENTS.mortality.value,
    solanaAnnualTonnes: solanaBenchmarkTonnes(),
  },

  /** §10 — staking katmanlari. */
  staking: [
    { name: "Sapling Locked 12m", lockMonths: 12, multiplier: 2.0, apyCap: 0.14 },
    { name: "Sapling Locked 6m", lockMonths: 6, multiplier: 1.3, apyCap: 0.09 },
    { name: "Open Stake", lockMonths: 6, multiplier: 1.0, apyCap: 0.07 },
  ],

  /** §10.1 — asgari dikim payi: m(t) = min(m0 + floor(t/4) x delta, mMax). */
  plantingShare: { m0: 0.10, delta: 0.05, mMax: 0.20, stepYears: 4 },

  /** §7 — satis. */
  sale: {
    tokensOffered: 5_000_000,
    tgeUnlockShare: 0.25,
    proceedsToLiquidity: 0.30,
    proceedsToPlanting: 0.40,
    /** Listelemede kilitlenen likidite pozisyonundaki SAPN. */
    liquiditySapn: 1_500_000,
  },
} as const;

// ---------------------------------------------------------------- tahsis

export interface AllocationRow {
  pool: string;
  share: number;
  amount: number;
}

/** §6.1 tablosu, yuzdelerden uretiliyor. */
export function allocation(): AllocationRow[] {
  return Object.entries(PARAMS.allocation).map(([pool, share]) => ({
    pool,
    share,
    amount: PARAMS.totalSupply * share,
  }));
}

// -------------------------------------------------------------- emisyon

/**
 * E0'i belgenin iki kisitindan turet: egri 14 yil surer ve toplam 40M dagitir.
 *
 * E(t) = E0 x 2^(-t/H) egrisinin 0..Y araligindaki integrali
 *
 *     integral = E0 x (H / ln2) x (1 - 2^(-Y/H))
 *
 * Buradan E0 tek basina cozuluyor. Belge E0'i vermiyor -- vermis olsaydi
 * elle yazilmis bir sayi daha olurdu.
 */
export function emissionConstant(): number {
  const { years, total, halfLife } = PARAMS.emission;
  return total / (integralFactor(years, halfLife));
}

/** Integralin E0 disindaki carpani: (H/ln2) x (1 - 2^(-Y/H)). */
function integralFactor(years: number, halfLife: number): number {
  return (halfLife / Math.LN2) * (1 - Math.pow(2, -years / halfLife));
}

/** Anlik emisyon hizi, t. yilda (SAPN/yil). */
export function emissionRate(t: number): number {
  return emissionConstant() * Math.pow(2, -t / PARAMS.emission.halfLife);
}

/**
 * y. yilda (1 tabanli) dagitilan toplam emisyon.
 *
 * Anlik hiz degil, yil boyunca integral: [y-1, y] araligi. Ikisini
 * karistirmak 1. yil icin 7.603.900 ile 6.981.200 arasindaki farki
 * yaratiyor -- ve belgedeki tablo dogru olani, integrali kullaniyor.
 */
export function emissionInYear(y: number): number {
  const { halfLife } = PARAMS.emission;
  const E0 = emissionConstant();
  const f = (t: number) => -(halfLife / Math.LN2) * Math.pow(2, -t / halfLife);
  return E0 * (f(y) - f(y - 1));
}

export interface EmissionRow {
  year: number;
  emission: number;
  cumulative: number;
  remaining: number;
}

/** §6.2 tablosunun tamami, 1..14. */
export function emissionSchedule(): EmissionRow[] {
  const rows: EmissionRow[] = [];
  let cumulative = 0;
  for (let y = 1; y <= PARAMS.emission.years; y++) {
    const emission = emissionInYear(y);
    cumulative += emission;
    rows.push({
      year: y,
      emission,
      cumulative,
      remaining: PARAMS.emission.total - cumulative,
    });
  }
  return rows;
}

/** Bir yildan digerine dusus orani (belge "yaklasik %16" diyor). */
export function annualDecay(): number {
  return 1 - Math.pow(2, -1 / PARAMS.emission.halfLife);
}

/** Aydan aya dusus orani (belge "yaklasik %1,4" diyor). */
export function monthlyDecay(): number {
  return 1 - Math.pow(2, -1 / (PARAMS.emission.halfLife * 12));
}

// --------------------------------------------------------- agac getirisi

/**
 * Bir agac icin odenen SAPN.
 *
 * Whitepaper'daki uc hatanin kok nedeni bu sayiydi: $1,50 / $0,01 = 150,
 * ama ornekler 15 kullandi. Artik tek yerden geliyor.
 */
export function sapnPerTree(sapnUsd = PARAMS.price.sapnUsd, treeUsd = PARAMS.price.treeUsd): number {
  if (!(sapnUsd > 0)) throw new RangeError("sapnUsd must be positive - it is the divisor");
  if (!(treeUsd > 0)) throw new RangeError("treeUsd must be positive");
  return treeUsd / sapnUsd;
}

/** Yillik tavan, agac basina SAPN: c x p. */
export function yieldCapPerTree(sapnUsd?: number, treeUsd?: number): number {
  return PARAMS.treeYield.cap * sapnPerTree(sapnUsd, treeUsd);
}

/** y. yilin agac getirisine ayrilan emisyonu. */
export function treeYieldEmission(y: number): number {
  return emissionInYear(y) * PARAMS.treeYield.shareOfEmission;
}

/**
 * Getiri tavaninin baglamayi biraktigi agac sayisi: N* = Et / (c x p).
 *
 * Bunun ustunde oransal pay tavanin altina duser ve tavan bir daha hic
 * baglamaz. Her yil emisyon dustugu icin esik de duser.
 */
export function yieldCapThreshold(y: number, sapnUsd?: number, treeUsd?: number): number {
  return treeYieldEmission(y) / yieldCapPerTree(sapnUsd, treeUsd);
}

// ------------------------------------------------------------- fiyat kurali

/** §8.1.1 — kuralin izin verdigi azami fiyat: 2C + 2F. */
export function priceCeiling(costPerTree: number): number {
  return 2 * costPerTree + 2 * PARAMS.price.maxMarginUsd;
}

/**
 * Fiyatin gecerli araligi: [taban, tavan].
 *
 * Kural (§8.1.1) yalnizca bir tavan koyuyor, ama geri donusum (§6.4) bir
 * taban da dayatiyor: saf SAPN aliminda hazineye P/2 ulastigi icin P, 2C'nin
 * altina inerse her agac zarar ediyor. Ikisi birlikte bir aralik yapiyor ve
 * o aralik maliyet dustukce ASAGI kayiyor -- yani fiyat sabit kalamaz.
 *
 * Bugunku $1,50 First Grove maliyetinde ($1,00) tabanin ALTINDA, Faz 2
 * maliyetinde ($0,35) tavanin USTUNDE. Ayni sayi iki farkli sebeple yanlis.
 */
export function priceValidRange(costPerTree: number): { floor: number; ceiling: number } {
  return { floor: 2 * costPerTree, ceiling: priceCeiling(costPerTree) };
}

/**
 * Verili bir fiyatin kural tavanini asmadan kaldirabilecegi asgari maliyet.
 *
 * P <= 2C + 2F  =>  C >= (P - 2F) / 2. Maliyet bunun altina dustugunde
 * fiyat indirilmek zorunda.
 */
export function costAtWhichPriceMustFall(priceUsd = PARAMS.price.treeUsd): number {
  return (priceUsd - 2 * PARAMS.price.maxMarginUsd) / 2;
}

/**
 * Bir agac satisinda hazineye ulasan tutar.
 *
 * USDC odemesi tam degerle gelir; SAPN odemesinin yarisi odul havuzuna
 * doner (§6.4). usdcShare = odemelerin USDC olan payi (0..1).
 */
export function treasuryPerTree(usdcShare: number, treeUsd = PARAMS.price.treeUsd): number {
  if (usdcShare < 0 || usdcShare > 1) throw new RangeError("usdcShare must be between 0 and 1");
  const sapnShare = 1 - usdcShare;
  return usdcShare * treeUsd + sapnShare * treeUsd * (1 - PARAMS.price.sapnRecycledShare);
}

/**
 * Maliyeti karsilamak icin gereken asgari USDC payi.
 *
 * 1'den buyuk cikarsa hicbir karisim yetmiyor demektir -- fiyat ya da
 * maliyet degismeli.
 */
export function breakEvenUsdcShare(costPerTree: number, treeUsd = PARAMS.price.treeUsd): number {
  const half = treeUsd * (1 - PARAMS.price.sapnRecycledShare);
  if (treeUsd === half) return costPerTree <= half ? 0 : Infinity;
  return (costPerTree - half) / (treeUsd - half);
}

// ------------------------------------------------------------------ karbon

/**
 * Yillik emilim, ton CO2.
 *
 * discounted=true ise mortalite indirimi uygulanir. Whitepaper'in tablosu
 * uygulanmamis degerleri tasiyor ama metni uygulanmis oldugunu soyluyor;
 * iki sutunu birden uretmek o celiskiyi gorunur kiliyor.
 */
export function absorptionTonnes(trees: number, discounted: boolean): number {
  const survival = discounted ? 1 - PARAMS.carbon.mortality : 1;
  return (trees * PARAMS.carbon.kgPerTreePerYear * survival) / 1000;
}

/** Solana'nin yillik emisyonunu asmak icin gereken DIKILMIS agac sayisi. */
export function carbonNegativeTrees(): number {
  const perTreeTonnes = absorptionTonnes(1, true);
  return PARAMS.carbon.solanaAnnualTonnes / perTreeTonnes;
}

// ----------------------------------------------------------------- staking

/**
 * §10.1 — t. yilda fidana cevrilmesi gereken asgari pay.
 *
 * Hesap baz puanla (tam sayi) yapiliyor, ondalikla degil: 0.10 + 0.05
 * kayan noktada 0.15000000000000002 veriyor ve o deger para hesabina
 * girdiginde 1400 SAPN yerine 1400.0000000000002 cikiyor. Yuzdeler burada
 * hep 5'in katlari, yani tam sayi aritmetigi hem dogru hem yeterli.
 */
export function minPlantingShare(year: number): number {
  const { m0, delta, mMax, stepYears } = PARAMS.plantingShare;
  const bp = (x: number) => Math.round(x * 10_000);   // baz puan
  const t = Math.max(0, year - 1);
  const stepped = bp(m0) + Math.floor(t / stepYears) * bp(delta);
  return Math.min(stepped, bp(mMax)) / 10_000;
}

export interface StakingOutcome {
  stakeSapn: number;
  apyCap: number;
  earnedSapn: number;
  liquidSapn: number;
  divertedSapn: number;
  treesFunded: number;
  plantingShare: number;
}

/** Bir staking senaryosunun tam sonucu, fidan sayisi dahil. */
export function stakingOutcome(
  stakeSapn: number,
  tierName: string,
  year = 1,
  sapnUsd?: number,
  treeUsd?: number,
): StakingOutcome {
  const tier = PARAMS.staking.find((t) => t.name === tierName);
  if (!tier) throw new RangeError(`unknown staking tier: ${tierName}`);

  /* Yuzdeler baz puandan geciyor: 100000 x 0.14 kayan noktada
     14000.000000000002 veriyor ve o kuyruk fidan sayisina kadar tasiniyor.
     Oranlar hep tam baz puan oldugu icin tam sayi aritmetigi kayipsiz. */
  const bp = (x: number) => Math.round(x * 10_000);
  const share = minPlantingShare(year);
  const earned = (stakeSapn * bp(tier.apyCap)) / 10_000;
  const diverted = (earned * bp(share)) / 10_000;
  return {
    stakeSapn,
    apyCap: tier.apyCap,
    earnedSapn: earned,
    liquidSapn: earned - diverted,
    divertedSapn: diverted,
    treesFunded: diverted / sapnPerTree(sapnUsd, treeUsd),
    plantingShare: share,
  };
}

// ------------------------------------------------------- olceklenebilirlik

export interface PhaseFunding {
  phase: string;
  cumulativeTrees: number;
  sapnRequired: number;
  shareOfSupply: number;
  fundable: boolean;
}

/**
 * Bir fazin SAPN ile finanse edilebilir olup olmadigi.
 *
 * Fidan fiyati USD-endeksli, yani SAPN ucuzken agac basina cok SAPN
 * gerekiyor. $0,01'de Faz 3 toplam arzin 3,75 katini istiyor -- yani
 * imkansiz. Bu kontrol o duvari gorunur kiliyor.
 */
export function phaseFunding(sapnUsd?: number, treeUsd?: number): PhaseFunding[] {
  const p = sapnPerTree(sapnUsd, treeUsd);
  return PARAMS.costCurve.map((c) => {
    const required = c.cumulative * p;
    return {
      phase: c.phase,
      cumulativeTrees: c.cumulative,
      sapnRequired: required,
      shareOfSupply: required / PARAMS.totalSupply,
      fundable: required <= PARAMS.totalSupply,
    };
  });
}

/** TGE'de dolasima cikan SAPN: satisin acilan kismi + likidite pozisyonu. */
export function circulatingAtTge(): number {
  const { tokensOffered, tgeUnlockShare, liquiditySapn } = PARAMS.sale;
  return tokensOffered * tgeUnlockShare + liquiditySapn;
}

// ============================================================== dayanikliik
//
// Asagidakiler modelin en onemli bolumu: token mekanizmasinin gercek dunya
// yukumluluklerini karsilayip karsilamadigi. Uc denetim de bunu sormamisti.

/** §8.5 — kurumsal hacim fiyat kademeleri. */
export const B2B_TIERS = [
  { minVolume: 100_000, pricePerTree: 0.70 },
  { minVolume: 10_000, pricePerTree: 0.90 },
  { minVolume: 1_000, pricePerTree: 1.10 },
  { minVolume: 0, pricePerTree: 1.50 },
] as const;

/** Verili hacimde gecerli kurumsal fiyat. */
export function b2bPrice(volume: number): number {
  const tier = B2B_TIERS.find((t) => volume >= t.minVolume);
  return tier!.pricePerTree;
}

/**
 * Staking odulunun fidana cevrilen kisminin finanse ettigi agac sayisi.
 *
 * §10.1'in vaadi: "her staker bir dikicidir". Bu fonksiyon o vaadin
 * buyuklugunu olcuyor -- ve olctugumuzde ortaya cikan sey, mekanizmanin
 * ormanin binde ikisini finanse ettigi.
 */
export function treesFromStakingDiversion(): { byYear: Array<{ year: number; trees: number; sapn: number }>; total: number } {
  const p = sapnPerTree();
  const stakingShare = 1 - PARAMS.treeYield.shareOfEmission;
  const byYear = [];
  let total = 0;
  for (let y = 1; y <= PARAMS.emission.years; y++) {
    const sapn = emissionInYear(y) * stakingShare * minPlantingShare(y);
    const trees = sapn / p;
    total += trees;
    byYear.push({ year: y, trees, sapn });
  }
  return { byYear, total };
}

export interface ForestFunding {
  targetTrees: number;
  partnerCostUsd: number;
  fromTokenSaleUsd: number;
  fromStakingDiversionTrees: number;
  remainingTrees: number;
  remainingShare: number;
  b2bRevenueNeededUsd: number;
}

/**
 * Yol haritasi hedefini gercekte ne finanse ediyor.
 *
 * Kullanicinin sorusu buydu ve cevabi sert: token mekanizmasi degil, satis.
 * Staking cevrimi 14 yilda 26 bin agac finanse ediyor; hedef 10 milyon.
 * Aradaki farki kapatacak tek kalem kurumsal satis, ve o da belgede
 * gelir kalemlerinden yalnizca biri olarak gecıyor.
 */
export function forestFunding(targetTrees = 10_000_000): ForestFunding {
  const partnerCost = PARAMS.costCurve.reduce((sum, c) => sum + c.newTrees * c.costPerTree, 0);
  const fromSale = PARAMS.sale.tokensOffered * PARAMS.price.sapnUsd * PARAMS.sale.proceedsToPlanting;
  const fromStaking = treesFromStakingDiversion().total;
  const remaining = targetTrees - fromStaking;
  return {
    targetTrees,
    partnerCostUsd: partnerCost,
    fromTokenSaleUsd: fromSale,
    fromStakingDiversionTrees: fromStaking,
    remainingTrees: remaining,
    remainingShare: remaining / targetTrees,
    /* Kalan agaclar kurumsal hacim fiyatindan satilirsa gereken ciro. */
    b2bRevenueNeededUsd: remaining * b2bPrice(remaining),
  };
}

/**
 * Agac basina yillik getiri, orman buyudukce.
 *
 * y = min(Et/N, c x p). Et sabit bir egriden geliyor ve dusuyor; N ise
 * hedefe dogru buyuyor. Yani proje dikimde ne kadar basarili olursa agac
 * basina getiri o kadar dusuyor. Tavan yalnizca orman kucukken bagliyor.
 */
export function treeYieldAtScale(year: number, treeCount: number): { sapnPerYear: number; usdPerYear: number; capBinding: boolean } {
  const share = treeYieldEmission(year) / treeCount;
  const cap = yieldCapPerTree();
  const paid = Math.min(share, cap);
  return {
    sapnPerYear: paid,
    usdPerYear: paid * PARAMS.price.sapnUsd,
    capBinding: share > cap,
  };
}

// ====================================================== bir fidan ne ediyor
//
// Fiyat USD uzerinden hesaplanir; SAPN yalnizca gosterim.
//
// Bu ayrim bir tercih degil, belgenin kendi tasarimi (§8.2 "USD-indexed").
// Ama belge SAPN karsiligini uc yerde ELLE yazmisti ve ucu de yanlisti.
// Elle yazilan bir donusum eskir; hesaplanan eskimez.
//
// §9.3'un ONEMLI kisitini bozmamak gerekiyor: "requires no oracle". Canli
// kur GOSTERIM icin kullanilabilir, ama getiri formulune giremez -- oraya
// giren sey sertifikaya yazilmis, odendigi andaki miktardir.

export interface CostLine {
  label: string;
  usd: number;
  note: string;
}

export interface TreeCost {
  phase: string;
  lines: CostLine[];
  /** Hazinenin karsilamak ZORUNDA oldugu: yalnizca dikim maliyeti. */
  mustCoverUsd: number;
  /**
   * Maliyet + azami marj. F bir TAVAN, bir ihtiyac degil -- hazine ondan
   * azini alabilir ve erken fazlarda aliyor. Ikisini karistirmak acigi
   * oldugundan buyuk gosterir.
   */
  costPlusMaxMarginUsd: number;
  /** Kuralin izin verdigi fiyat araligi. */
  priceFloorUsd: number;
  priceCeilingUsd: number;
}

/**
 * Bir fidanin dolar dokumu: para nereye gidiyor.
 *
 * Izleme (§9.5, uc yila yayili $0,045) marjin ICINDEN cikiyor, ustune
 * degil -- §9.5 onu "marjin bir yuzdesi" olarak tanimliyor. Ayri satir
 * olarak gosteriliyor cunku alicinin gormek istedigi sey bu.
 */
export function treeCost(costPerTree?: number, phase = "current"): TreeCost {
  const C = costPerTree ?? PARAMS.costCurve[0].costPerTree;
  const F = PARAMS.price.maxMarginUsd;
  const monitoring = 0.045;   // §9.5, uc yila yayili

  const lines: CostLine[] = [
    { label: "Planting (partner)", usd: C,
      note: "documented weighted-average partner cost, previous quarter (§8.1)" },
    { label: "Monitoring, 3 years", usd: monitoring,
      note: "individual monitoring; site-level reporting thereafter (§9.5)" },
    { label: "Verification & operations", usd: F - monitoring,
      note: "the remainder of the F ceiling (§8.1.1, §9.6)" },
  ];

  return {
    phase,
    lines,
    mustCoverUsd: C,
    costPlusMaxMarginUsd: C + F,
    /* Taban: SAPN odemesinin yarisi havuza dondugu icin (§6.4) hazineye
       P/2 ulasiyor; maliyeti karsilamak icin P >= 2C gerekiyor. */
    priceFloorUsd: 2 * C,
    priceCeilingUsd: priceCeiling(C),
  };
}

export interface SapnQuote {
  usd: number;
  /** Piyasa fiyati yoksa null -- uydurulmuyor. */
  sapnPriceUsd: number | null;
  sapn: number | null;
  basis: "market" | "sale-price" | "unavailable";
  note: string;
}

/**
 * Bir USD tutarinin SAPN karsiligi, gosterim icin.
 *
 * TGE oncesi piyasa fiyati YOK. O durumda §7 satis fiyati referans
 * aliniyor ve bunun bir piyasa fiyati olmadigi acikca soyleniyor. Uydurma
 * bir kur gostermek, olmayan bir likiditeyi varmis gibi gostermek olur.
 *
 * Donen deger her zaman hangi tabana dayandigini tasiyor; cagiran onu
 * gostermek zorunda.
 */
export function sapnQuote(usd: number, marketPriceUsd?: number | null): SapnQuote {
  if (marketPriceUsd && marketPriceUsd > 0) {
    return {
      usd, sapnPriceUsd: marketPriceUsd, sapn: usd / marketPriceUsd,
      basis: "market",
      note: "at the current market price",
    };
  }
  const sale = PARAMS.price.sapnUsd;
  return {
    usd, sapnPriceUsd: sale, sapn: usd / sale,
    basis: "sale-price",
    note: `at the Section 7 sale price of $${sale} — SAPN is not yet trading, so this is a reference, not a market rate`,
  };
}

// ============================================================ sembol tablosu
//
// Belgede alti formul var ve terimleri alti ayri yere dagilmis durumda
// (satir 136, 248, 364, 380, 433, 449). Tanimlar teknik olarak MEVCUT ama
// duzyazi icine gomulu: "where P is the retail package price, C is the
// documented weighted-average partner cost per tree for the preceding
// quarter, and F = $0.20 is..." -- tek cumlede uc tanim. "C nedir" diye
// arayan biri bulamiyor.
//
// Ayrica uc gercek kusur var: E0 hicbir yerde tanimli degil, m iki farkli
// buyuklugu gosteriyor (kilit carpani ve dikim payi), ve y ile n_new
// adlandirilmamis.
//
// Tablo buradan uretiliyor ki degerler formullerle ayni kaynaktan gelsin.

/**
 * Bir sayinin statusu.
 *
 * Etiketsiz bir sayi, gercek farkli ciktiginda "hata" olur; etiketli olan
 * "guncellenir". Aradaki fark guvenilirligin tamami.
 */
export type Provenance = "measured" | "assumed" | "computed" | "parameter" | "covenant";

export interface SymbolRow {
  symbol: string;
  meaning: string;
  unit: string;
  /** Bugunku degeri, varsa. Serbest degisken ise null. */
  value: string | null;
  provenance: Provenance;
  /** Whitepaper bolumu. */
  section: string;
}

const fmtNum = (x: number, d = 0) =>
  x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Belgedeki butun semboller, tek yerde. */
export function symbolTable(): SymbolRow[] {
  const P = PARAMS.price;
  return [
    { symbol: "t", meaning: "Years since launch", unit: "years", value: null,
      provenance: "parameter", section: "6.2, 10.1" },
    { symbol: "E(t)", meaning: "Emission rate at time t", unit: "SAPN/year", value: null,
      provenance: "computed", section: "6.2" },
    { symbol: "E₀", meaning: "Initial emission constant, solved so the curve runs 14 years and releases exactly 40,000,000",
      unit: "SAPN/year", value: fmtNum(emissionConstant()), provenance: "computed", section: "6.2" },
    { symbol: "E", meaning: "The period's staking emission", unit: "SAPN", value: null,
      provenance: "computed", section: "10" },

    { symbol: "P", meaning: "Retail package price, what a buyer pays for one tree. Prices are set in USD; SAPN amounts are derived", unit: "USD",
      value: "$" + P.treeUsd.toFixed(2), provenance: "parameter", section: "8.1.1" },
    { symbol: "C", meaning: "Partner cost, documented weighted average paid to the planting partner for the preceding quarter",
      unit: "USD/tree", value: "$" + PARAMS.costCurve[0].costPerTree.toFixed(2) + " (First Grove)",
      provenance: "measured", section: "8.1.1" },
    { symbol: "F", meaning: "Operating margin ceiling, the most we may retain per tree. A ceiling, not a target",
      unit: "USD/tree", value: "$" + P.maxMarginUsd.toFixed(2), provenance: "covenant", section: "8.1.1" },

    { symbol: "y", meaning: "Tree yield, SAPN paid to a tree's owner per year", unit: "SAPN/year",
      value: null, provenance: "computed", section: "9.3" },
    { symbol: "Eₜ", meaning: "The period's tree-yield emission, 25% of the period's emission", unit: "SAPN",
      value: fmtNum(treeYieldEmission(1)) + " (year 1)", provenance: "computed", section: "9.3" },
    { symbol: "N", meaning: "Total verified tree cNFTs in existence", unit: "trees", value: null,
      provenance: "measured", section: "9.3" },
    { symbol: "p", meaning: "SAPN equivalent recorded on that tree's certificate at purchase — the USD paid, converted at the reference rate that day and then frozen",
      unit: "SAPN", value: fmtNum(sapnPerTree()) + " at today's prices", provenance: "computed", section: "9.3" },
    { symbol: "c", meaning: "Yield cap, a share of what was paid, per year", unit: "share",
      value: (PARAMS.treeYield.cap * 100).toFixed(0) + "%", provenance: "covenant", section: "9.3" },

    { symbol: "r", meaning: "Reinvestment share chosen by the tree owner", unit: "share",
      value: "0 to 100%, default 0", provenance: "parameter", section: "9.4" },
    { symbol: "N_owned", meaning: "Trees held by one owner", unit: "trees", value: null,
      provenance: "measured", section: "9.4" },
    { symbol: "n_new", meaning: "New saplings funded by reinvestment in a period", unit: "trees",
      value: null, provenance: "computed", section: "9.4" },
    { symbol: "p_current", meaning: "SAPN equivalent of a sapling package now, converted from its USD price at the live rate",
      unit: "SAPN", value: null, provenance: "computed", section: "9.4" },

    { symbol: "s", meaning: "User's staked SAPN", unit: "SAPN", value: null,
      provenance: "measured", section: "10" },
    { symbol: "μ", meaning: "Lock multiplier: 2.0x at a 12-month lock, 1.3x at 6 months, 1.0x open",
      unit: "multiplier", value: "1.0 to 2.0", provenance: "covenant", section: "10" },
    { symbol: "w", meaning: "Stake weight, w = s × μ", unit: "weighted SAPN", value: null,
      provenance: "computed", section: "10" },
    { symbol: "Σw", meaning: "Sum of every staker's weight", unit: "weighted SAPN", value: null,
      provenance: "measured", section: "10" },
    { symbol: "APY_cap", meaning: "Per-tier annual rate ceiling", unit: "share/year",
      value: "14% / 9% / 7%", provenance: "covenant", section: "10" },

    { symbol: "σ(t)", meaning: "Minimum share of a staking reward converted to saplings in year t",
      unit: "share", value: (minPlantingShare(1) * 100).toFixed(0) + "% rising to " + (PARAMS.plantingShare.mMax * 100).toFixed(0) + "%",
      provenance: "covenant", section: "10.1" },
    { symbol: "σ₀", meaning: "Starting minimum planting share", unit: "share",
      value: (PARAMS.plantingShare.m0 * 100).toFixed(0) + "%", provenance: "covenant", section: "10.1" },
    { symbol: "Δ", meaning: "Step added to sigma every four years", unit: "share",
      value: (PARAMS.plantingShare.delta * 100).toFixed(0) + "%", provenance: "covenant", section: "10.1" },
    { symbol: "σ_max", meaning: "Ceiling on the planting share", unit: "share",
      value: (PARAMS.plantingShare.mMax * 100).toFixed(0) + "%", provenance: "covenant", section: "10.1" },
  ];
}

/** Statuslerin okura ne anlattigi. Tablonun altina konuyor. */
export const PROVENANCE_NOTES: Record<Provenance, string> = {
  covenant: "published and fixed. Changing it would change what was promised.",
  parameter: "published and adjustable under a stated rule, with notice.",
  measured: "read from the world or the chain. Carries a date and a source.",
  assumed: "an estimate we have not measured yet. Replaced when we can measure it.",
  computed: "derived from the rows above. Never written by hand.",
};

/** Tabloyu markdown olarak uret. Belgeye buradan gomulecek. */
export function symbolTableMarkdown(): string {
  const out = [
    "| Symbol | Meaning | Unit | Value today | Status | Defined in |",
    "|---|---|---|---|---|---|",
  ];
  for (const r of symbolTable()) {
    out.push("| **" + r.symbol + "** | " + r.meaning + " | " + r.unit + " | " +
      (r.value ?? "—") + " | " + r.provenance + " | §" + r.section + " |");
  }
  return out.join("\n");
}
