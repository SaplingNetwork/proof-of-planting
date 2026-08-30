/**
 * Tokenomik raporu: modelin urettigi degerler ile whitepaper'da yazanlar
 * yan yana.
 *
 *   npm run tokenomics
 *   npm run tokenomics -- --md      markdown tablo olarak (belgeye gomulecek)
 *
 * Belgeye giren her sayi buradan cikmali. Elle yazilan bir rakam, bir
 * sonraki calistirmada UYUSMAZLIK satiri olarak gorunur.
 */
import {
  PARAMS, MEASUREMENTS, measurementAgeDays, staleMeasurements, allocation, emissionConstant, emissionInYear, emissionSchedule,
  annualDecay, monthlyDecay, sapnPerTree, yieldCapPerTree, yieldCapThreshold,
  priceCeiling, treasuryPerTree, breakEvenUsdcShare, absorptionTonnes,
  carbonNegativeTrees, minPlantingShare, stakingOutcome, phaseFunding,
  circulatingAtTge,
} from "../src/tokenomics.ts";

for (const s of [process.stdout, process.stderr]) {
  try { (s as any).setDefaultEncoding?.("utf8"); } catch { /* akis farkli olabilir */ }
}

const MD = process.argv.includes("--md");
const n = (x: number, d = 0) =>
  x.toLocaleString("en-US", { minimumFractionDigits: d, maximumFractionDigits: d });

/** Whitepaper'da su an yazan degerler. Dogru kabul edilmiyor; karsilastirma icin. */
const PUBLISHED = {
  emission: { 1: 6_981_200, 2: 5_870_466, 3: 4_936_454, 5: 3_490_600, 7: 2_468_227, 10: 1_467_617, 14: 733_808 },
  /* §13 tablosu artik iki sutun tasiyor. Karsilastirma INDIRIMLI sutuna
     yapiliyor -- metin her yerde indirimli rakami kullaniyor. */
  absorption: { 1_000: 18, 25_000: 440, 250_000: 4_400, 2_500_000: 44_000, 10_000_000: 176_000 },
  /* Bu degerler belgede su an dogru yaziyor. Burada tutulmalarinin sebebi
     geri gitmeleri halinde raporun yakalamasi. */
  yieldThreshold: 116_000,
  carbonNegativeTrees: 199_000,
  neutraliseSolanaTrees: 199_000,
  stakingExampleTrees: 9,
  capPerTree: 15,
} as const;

const issues: string[] = [];
function compare(label: string, model: number, published: number, tol = 0.01) {
  const off = Math.abs(model - published) / Math.abs(published);
  const ok = off <= tol;
  if (!ok) {
    issues.push(
      `${label}: model ${n(model, model < 100 ? 2 : 0)}, belge ${n(published, published < 100 ? 2 : 0)}` +
      ` (${(model / published).toFixed(2)}x)`,
    );
  }
  return ok;
}

function h(t: string) { console.log(MD ? `\n## ${t}\n` : `\n${t}\n${"-".repeat(t.length)}`); }
function row(cells: string[]) { console.log(MD ? `| ${cells.join(" | ")} |` : "  " + cells.join("  ")); }
function sep(cols: number) { if (MD) console.log(`|${" --- |".repeat(cols)}`); }

console.log(MD ? "# SAPN tokenomik modeli — hesaplanan degerler" : "\nSAPN TOKENOMIK MODELI");
console.log(MD ? `\n> Uretim: \`npm run tokenomics -- --md\`. Elle duzenlenmemeli.\n` : "");

// ------------------------------------------------------------------ tahsis
h("Tahsis");
row(["Havuz", "Pay", "Miktar"]); sep(3);
for (const a of allocation()) row([a.pool, `%${(a.share * 100).toFixed(0)}`, n(a.amount)]);
row(["**Toplam**", `%${(allocation().reduce((s, a) => s + a.share, 0) * 100).toFixed(0)}`,
     n(allocation().reduce((s, a) => s + a.amount, 0))]);

// ----------------------------------------------------------------- emisyon
h("Emisyon programi");
console.log(MD ? `E₀ = **${n(emissionConstant())}** SAPN/yil (14 yil ve 40M kisitindan turetildi)\n`
                : `  E0 = ${n(emissionConstant())} SAPN/yil (turetildi)\n`);
row(["Yil", "Emisyon", "Kumulatif", "Kalan", "Belgede"]); sep(5);
for (const r of emissionSchedule()) {
  const pub = (PUBLISHED.emission as Record<number, number>)[r.year];
  if (pub) compare(`Emisyon yil ${r.year}`, r.emission, pub);
  row([String(r.year), n(r.emission), n(r.cumulative), n(r.remaining), pub ? n(pub) : "—"]);
}
console.log(MD ? `\nYillik dusus **%${(annualDecay() * 100).toFixed(1)}**, aylik **%${(monthlyDecay() * 100).toFixed(2)}**`
                : `\n  yillik dusus %${(annualDecay() * 100).toFixed(1)}  aylik %${(monthlyDecay() * 100).toFixed(2)}`);

// ------------------------------------------------------------ agac getirisi
h("Agac getirisi");
const p = sapnPerTree(), capT = yieldCapPerTree();
compare("Tavan (SAPN/agac/yil)", capT, PUBLISHED.capPerTree);
console.log(MD
  ? `- Agac basina odenen SAPN: **${n(p)}** ($${PARAMS.price.treeUsd.toFixed(2)} ÷ $${PARAMS.price.sapnUsd})\n` +
    `- Yillik tavan: **${n(capT)} SAPN/agac** (%${PARAMS.treeYield.cap * 100} × ${n(p)})`
  : `  agac basina SAPN : ${n(p)}\n  yillik tavan     : ${n(capT)} SAPN`);
console.log("");
row(["Yil", "Agac getirisi emisyonu", "Esik N*", "Hangi faz"]); sep(4);
for (const y of [1, 2, 3, 5, 7, 10, 14]) {
  const th = yieldCapThreshold(y);
  const faz = th < 25_000 ? "Faz 1 alti" : th < 250_000 ? "Faz 1–2 arasi" : "Faz 2 ustu";
  row([String(y), n(emissionInYear(y) * PARAMS.treeYield.shareOfEmission), n(th), faz]);
}
compare("Getiri tavani esigi (yil 1)", yieldCapThreshold(1), PUBLISHED.yieldThreshold);

// -------------------------------------------------------------- fiyat
h("Fiyat kurali ve hazineye ulasan tutar");
row(["Asama", "Maliyet C", "Tavan 2C+2F", "$1,50 uygun mu", "Saf SAPN'de hazine", "Basa bas USDC payi"]); sep(6);
for (const c of PARAMS.costCurve) {
  const ceil = priceCeiling(c.costPerTree);
  const be = breakEvenUsdcShare(c.costPerTree);
  row([c.phase, `$${c.costPerTree.toFixed(2)}`, `$${ceil.toFixed(2)}`,
       PARAMS.price.treeUsd <= ceil ? "evet" : "HAYIR",
       `$${treasuryPerTree(0).toFixed(2)} vs $${c.costPerTree.toFixed(2)}` +
         (treasuryPerTree(0) < c.costPerTree ? "  ACIK" : "  ok"),
       be <= 0 ? "gerekmiyor" : be > 1 ? "IMKANSIZ" : `%${(be * 100).toFixed(0)}`]);
}

// ------------------------------------------------------------------ karbon
h("Karbon emilimi");
row(["Faz", "Kumulatif agac", "Indirimsiz", "Indirimli (%20)", "Belgede"]); sep(5);
for (const c of PARAMS.costCurve) {
  const pub = (PUBLISHED.absorption as Record<number, number>)[c.cumulative];
  row([c.phase, n(c.cumulative), `${n(absorptionTonnes(c.cumulative, false))} t`,
       `${n(absorptionTonnes(c.cumulative, true))} t`, pub ? `${n(pub)} t` : "—"]);
  /* Yuvarlanmis degerler karsilastiriliyor: belge "~18 t" yaziyor, model
     17,6 uretiyor ve ikisi ayni sayidir. Ham degerde %1 tolerans, kucuk
     rakamlarda yuvarlama farkini hata sanip her kosuda oturuyordu. */
  const disc = Math.round(absorptionTonnes(c.cumulative, true));
  if (pub && disc !== Math.round(pub)) {
    issues.push(`Emilim ${c.phase}: belge ${n(pub)} t, model ${n(disc)} t (indirimli)`);
  }
}
const cn = carbonNegativeTrees();
compare("Carbon-negative esigi", cn, PUBLISHED.carbonNegativeTrees);
compare("Solana notrleme (§8.4)", cn, PUBLISHED.neutraliseSolanaTrees);
console.log(MD ? `\nCarbon-negative esigi: **${n(cn)}** dikilmis agac` : `\n  carbon-negative esigi: ${n(cn)} agac`);

// ----------------------------------------------------------------- staking
h("Staking");
row(["Yil", "Asgari dikim payi"]); sep(2);
for (const y of [1, 5, 9]) row([`${y}+`, `%${(minPlantingShare(y) * 100).toFixed(0)}`]);
console.log("");
const ex = stakingOutcome(100_000, "Sapling Locked 12m", 1);
/* Belge bu sayiyi bilerek yuvarliyor ("roughly 9 saplings"), o yuzden
   karsilastirma da yuvarlanmis deger uzerinden. Tolerans genisletmek
   gercek kaymalari da gizlerdi. */
compare("Staking ornegi fidan sayisi", Math.round(ex.treesFunded), PUBLISHED.stakingExampleTrees);
console.log(MD
  ? `Ornek: **${n(ex.stakeSapn)} SAPN**, 12 ay kilit, 1. yil\n\n` +
    `- Kazanc: ${n(ex.earnedSapn)} SAPN (%${(ex.apyCap * 100).toFixed(0)} tavan)\n` +
    `- Likit: ${n(ex.liquidSapn)} SAPN\n` +
    `- Fidana: ${n(ex.divertedSapn)} SAPN = **${ex.treesFunded.toFixed(2)} fidan**`
  : `  ornek: ${n(ex.stakeSapn)} SAPN -> ${n(ex.earnedSapn)} kazanc, ${n(ex.divertedSapn)} fidana = ${ex.treesFunded.toFixed(2)} fidan`);

// ------------------------------------------------------- olceklenebilirlik
h("SAPN ile odeme fazlara olcekleniyor mu");
row(["Faz", "Agac", "Gereken SAPN", "Arza orani", "Mumkun mu"]); sep(5);
for (const f of phaseFunding()) {
  row([f.phase, n(f.cumulativeTrees), n(f.sapnRequired),
       `${f.shareOfSupply.toFixed(2)}x`, f.fundable ? "evet" : "HAYIR"]);
  if (!f.fundable) issues.push(`${f.phase} SAPN ile finanse edilemez: toplam arzin ${f.shareOfSupply.toFixed(2)} kati gerekiyor`);
}
console.log(MD ? `\nTGE'de dolasim: **${n(circulatingAtTge())}** SAPN (%${(circulatingAtTge() / PARAMS.totalSupply * 100).toFixed(2)})`
                : `\n  TGE dolasim: ${n(circulatingAtTge())} SAPN (%${(circulatingAtTge() / PARAMS.totalSupply * 100).toFixed(2)})`);

// ---------------------------------------------------------------- olcumler
h("Olcumler — tarihi ve kaynagi");
row(["Olcum", "Deger", "Tarihi", "Yas", "Kaynak"]); sep(5);
for (const [key, m] of Object.entries(MEASUREMENTS)) {
  const age = measurementAgeDays(m as any);
  row([key, String((m as any).value), (m as any).asOf,
       `${age} gun${age > 365 ? " ESKI" : ""}`, (m as any).source.slice(0, 54)]);
}
const stale = staleMeasurements(365);
if (stale.length) {
  for (const st of stale) {
    issues.push(`Olcum eskimis: ${st.key}, ${st.ageDays} gundur guncellenmedi (${st.m.asOf})`);
  }
}

// ------------------------------------------------------------ uyusmazliklar
h("Belge ile uyusmazliklar");
if (!issues.length) {
  console.log(MD ? "Uyusmazlik yok." : "  uyusmazlik yok");
} else {
  for (const i of issues) console.log(MD ? `- ${i}` : `  • ${i}`);
  console.log(MD ? `\n**${issues.length} uyusmazlik.**` : `\n  ${issues.length} uyusmazlik`);
}

process.exit(issues.length ? 1 : 0);
