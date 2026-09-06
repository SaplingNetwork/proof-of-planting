/**
 * Belgenin uslubunu koruyan testler -- denetim maddesi 11.
 *
 * whitepaper.test.ts belgedeki SAYILARI modelle karsilastiriyor. Bu dosya
 * baska bir seye bakiyor: belgenin kendi durustlugu hakkinda yorum yapmasina.
 *
 * "we would rather X than Y" belgede ON kez geciyordu; yaninda "we state this
 * plainly", "the reason is worth spelling out", "we are not going to pretend
 * otherwise". Hepsi ayni isi yapiyordu: durustlugu, hayali bir sahtekar
 * alternatifle karsilastirarak ilan etmek.
 *
 * Sorun uslup degil, etki. Durustlugunu her bin kelimede bir hatirlatan metin
 * daha az durust okunur. Ayni gerekce sitedeki "Bu sayfa sizden guvenmenizi
 * istemiyor" cumlesinin kaldirilmasinda da vardi. Dogru olan yorumu silip
 * bilgiyi birakmak: soylenen sey zaten kendini gosteriyor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const HERE = dirname(fileURLToPath(import.meta.url));
const DOC = join(HERE, "..", "..", "Sapling Network", "whitepaper-v2.md");
const doc = readFileSync(DOC, "utf8");

/**
 * DIKKAT -- bu dosyanin en onemli satiri.
 *
 * Belge bazi bolumlerde ~98 sutunda ELLE sarilmis. Ham metinde arama yapan
 * bir kontrol, satir sonunu asan her ornegi kacirir. Bu testleri ilk
 * yazdigimda tam bunu yaptim: "we would rather" dokuz sanmistim, onuncusu
 * "we would\nrather" diye sariliydi. Ne grep gordu, ne test.
 *
 * O yuzden asagidaki her sey duzlestirilmis metin uzerinde calisiyor.
 */
const flat = doc.replace(/\s+/g, " ");

/** Blok = bos satirla ayrilmis parca. Sarma bloklarin icinde kaliyor. */
const bloklar = doc
  .split(/\n[ \t]*\n/)
  .map((b) => b.replace(/\s+/g, " ").trim())
  .filter((b) => b.length > 0 && !b.startsWith("|") && !b.startsWith("#"));

test("duzlestirme calisiyor - yoksa asagidakiler sahte yesil olurdu", () => {
  /* Sarilmis bir cumle parcasi: ham metinde YOK, duz metinde VAR. Bu kontrol
     dusserse geri kalan testler bir sey olcmuyor demektir. */
  assert.ok(bloklar.length > 100, "blok cikarilamadi: " + bloklar.length);
  assert.ok(flat.includes("A batch record on Solana can be verified in twenty years"),
    "duz metin beklendigi gibi kurulmadi");
  assert.ok(flat.length < doc.length, "duzlestirme hicbir seyi kisaltmadi");
});

test("belge kendi durustlugu hakkinda yorum yapmiyor", () => {
  const kez = (re: RegExp) => (flat.match(re) ?? []).length;

  /* Tek istisna §15: bir danisma kurulu yerine kucuk bir ekip secildigini
     soyluyor ve karsitlik gercek bir bilgi tasiyor. Bir kez = cumle,
     on kez = tik. Sinir bu yuzden 0 degil 1. */
  assert.equal(kez(/we would rather/gi), 1,
    "'we would rather' tekrar cogaldi - §15'teki tek kullanim disinda kalmali");

  for (const kalip of [
    /we state this plainly/gi,
    /worth (spelling out|stating plainly|showing|being exact)/gi,
    /we are not going to pretend/gi,
    /than pretend/gi,
    /than discover/gi,
  ]) {
    assert.equal(kez(kalip), 0,
      "kendi durustlugu hakkinda yorum geri geldi: " + kalip.source);
  }
});

/**
 * "X, not Y" karsitligi belgenin en isleyen figuru -- ve tam o yuzden
 * asiriya kaciyor. whitepaper.test.ts bazilarini bilerek sabitliyor
 * ("Evidence is graded, not gated"), cunku ayrimin kendisi anlam tasiyor.
 *
 * Burada sinirlanan tek sey KUMELENME: ayni blokta iki kez gecerse ritim
 * tekliyor ve ikisi birden guc kaybediyor. Dort blokta oluyordu.
 */
test("hicbir blok ayni karsitligi iki kez kurmuyor", () => {
  const suclu = bloklar
    .map((b) => ({ bas: b.slice(0, 55), n: (b.match(/, not [a-z]/g) ?? []).length }))
    .filter((x) => x.n > 1);

  assert.deepEqual(suclu, [],
    "blokta 'X, not Y' iki kez: " + suclu.map((x) => x.bas).join(" / "));
});

test("hicbir blok 'rather than'i uc kez kurmuyor", () => {
  const suclu = bloklar
    .map((b) => ({ bas: b.slice(0, 55), n: (b.match(/rather than/g) ?? []).length }))
    .filter((x) => x.n > 2);

  assert.deepEqual(suclu, [],
    "blokta 'rather than' uc kez: " + suclu.map((x) => x.bas).join(" / "));
});
