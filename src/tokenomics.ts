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
    { phase: "First Grove", year: "2026", cumulative: 1_000, newTrees: 1_000, costPerTree: 1.00 },
    { phase: "Phase 1", year: "2027", cumulative: 25_000, newTrees: 24_000, costPerTree: 0.60 },
    { phase: "Phase 2", year: "2028-29", cumulative: 250_000, newTrees: 225_000, costPerTree: 0.35 },
    { phase: "Phase 3", year: "2030-32", cumulative: 2_500_000, newTrees: 2_250_000, costPerTree: 0.15 },
    { phase: "Phase 4", year: "2033-36", cumulative: 10_000_000, newTrees: 7_500_000, costPerTree: 0.12 },
  ],

  /** §13 — karbon. */
  carbon: {
    /** Olgun agac basina yillik emilim, kg CO2. */
    kgPerTreePerYear: 22,
    /** §13.1 — mortalite indirimi. Her emilim rakamina uygulanir. */
    mortality: 0.20,
    /** §13.3 — Solana Foundation'in yayimladigi yillik ag emisyonu, ton. */
    solanaAnnualTonnes: 8_786,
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
