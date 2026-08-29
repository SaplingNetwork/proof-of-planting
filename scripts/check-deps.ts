/**
 * Bagimliliklar guncel mi, ve bilinen bir acik var mi.
 *
 *   npm run deps
 *
 * NEDEN OTOMATIK GUNCELLEME YOK
 * -----------------------------
 * Bu depo Solana islemi imzaliyor, sertifika basabilen bir anahtar tutuyor
 * (.issuer-key.json) ve Arweave'e geri alinamaz yukleme yapiyor. Bagimliliklari
 * kendiliginden guncellemek burada bir guvenlik onlemi degil, saldiri yuzeyi:
 * ele gecirilmis bir npm surumu dogrudan basim anahtarinin durdugu makineye
 * iner. Bu yuzden bu betik hicbir seyi guncellemiyor -- yalnizca soyluyor.
 * Guncellemeye insan karar veriyor, testler kosuyor, kilit dosyasi commit
 * ediliyor.
 *
 * Ayni sebeple kurulum `npm install` degil `npm ci` ile yapilmali: ilki
 * `^` araliklari icinde sessizce yeni bir minor surum cekebiliyor, ikincisi
 * kilit dosyasina birebir uyuyor.
 *
 * Cikis kodu: acik varsa ya da kontrol kosamadiysa 1, yalnizca eski surum
 * varsa 0. Eskimis olmak bir hata degil; acik olmak, ve kontrolun sessizce
 * kosmamasi, hatadir.
 */
import { spawnSync } from "node:child_process";

const NPM = process.platform === "win32" ? "npm.cmd" : "npm";

/* Windows'ta npm bir .cmd toplu dosyasi ve Node 20+ onu kabuk olmadan
   calistirmayi reddediyor -- spawnSync EINVAL donuyor. Bu betigin ilk
   surumu tam olarak buna takildi ve iki komutu da hic calistiramadan
   "hepsi guncel, acik yok" yazdi. Kabuk yalnizca Windows'ta aciliyor;
   argumanlar sabit ve kullanicidan gelmiyor, o yuzden birlestirilmeleri
   bir sorun degil. */
const SHELL = process.platform === "win32";

type Result<T> = { ok: true; data: T } | { ok: false; why: string };

/** npm bulgu varken sifir disi donuyor; cikti yine gecerli JSON. O yuzden
    basari olcutu cikis kodu degil, ayristirilabilir bir govde. */
function npmJson(args: string[]): Result<any> {
  const r = spawnSync(NPM, args, { encoding: "utf8", shell: SHELL });
  if (r.error) return { ok: false, why: `${NPM} calistirilamadi: ${r.error.message}` };
  const out = (r.stdout ?? "").trim();
  if (!out) return { ok: false, why: `${NPM} ${args[0]} bos cikti verdi` };
  try {
    return { ok: true, data: JSON.parse(out) };
  } catch {
    return { ok: false, why: `${NPM} ${args[0]} ciktisi JSON degil` };
  }
}

console.log("\nBagimlilik kontrolu\n");
let broken = 0;
let vulnerable = 0;

// ------------------------------------------------------------------ eskimis
const outdated = npmJson(["outdated", "--json"]);
if (!outdated.ok) {
  console.log("  Surumler  ✗ KONTROL EDILEMEDI -- " + outdated.why);
  broken++;
} else {
  const rows = Object.entries<any>(outdated.data);
  if (!rows.length) {
    console.log("  Surumler  hepsi guncel");
  } else {
    console.log("  Surumler  " + rows.length + " paket geride\n");
    const w = Math.max(...rows.map(([n]) => n.length));
    for (const [name, info] of rows) {
      /* Major atlama ile minor atlama ayni sey degil: ilki API kirar,
         ikincisi genelde kirmaz. Ayirt edilmeden bakilan bir liste
         okunmuyor. */
      const cur = String(info.current ?? "-");
      const latest = String(info.latest ?? "-");
      const major = cur.split(".")[0] !== latest.split(".")[0] ? "  (major)" : "";
      console.log(`    ${name.padEnd(w)}  ${cur} -> ${latest}${major}`);
    }
  }
}

// -------------------------------------------------------------------- acik
console.log("");
const audit = npmJson(["audit", "--json"]);
if (!audit.ok) {
  console.log("  Acikler   ✗ KONTROL EDILEMEDI -- " + audit.why);
  broken++;
} else {
  const v = audit.data?.metadata?.vulnerabilities ?? {};
  vulnerable = Number(v.total ?? 0);
  if (vulnerable === 0) {
    console.log("  Acikler   bilinen acik yok");
  } else {
    const parts = ["critical", "high", "moderate", "low"]
      .filter((k) => Number(v[k] ?? 0) > 0)
      .map((k) => `${v[k]} ${k}`);
    console.log(`  Acikler   ${vulnerable} adet — ${parts.join(", ")}\n`);

    /* Hangi dogrudan bagimliligin getirdigi onemli: bir acik gecisli bir
       pakette olsa bile duzeltmesi bizim package.json'imizda. */
    const direct = Object.entries<any>(audit.data.vulnerabilities ?? {})
      .filter(([, info]) => info?.isDirect)
      .map(([name, info]) => `    ${name}  (${info.severity})`);
    if (direct.length) {
      console.log("    dogrudan bagimliliklarimizda:");
      console.log(direct.join("\n"));
      console.log("");
    }
    console.log(`    ayrinti: ${NPM} audit`);
  }
}

console.log(`
  Guncellemek icin, tek tek ve bilerek:

    ${NPM} install <paket>@<surum>     tek paketi yukselt
    ${NPM} test                        testler hala geciyor mu
    git add package.json package-lock.json

  Toplu \`${NPM} update\` ya da \`${NPM} audit fix --force\` yapma: bu depo
  sertifika basan bir anahtar tutuyor ve kirilan bir bagimlilik sessizce
  yanlis islem imzalatabilir.
`);

if (broken) {
  console.log(`  ✗ ${broken} kontrol kosamadi — "sorun yok" demiyoruz.\n`);
}
process.exit(broken > 0 || vulnerable > 0 ? 1 : 0);
