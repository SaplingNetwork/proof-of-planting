/**
 * Ödül havuzunun bölüşümü kapanıyor mu, ve her ödülün kaynağı yazılı mı.
 *
 * 8 Eylul 2026 denetim okumasindaki D5 bulgusu: §10 emisyonu %75 staking +
 * %25 agac getirisi diye boluyordu -- toplam %100 -- ama §9.3 ayrica Senior
 * Member'lara agac basina dikim odulu vaat ediyor ve *ikisi de ayni havuzdan*
 * diyordu. O odule ayrilmis pay yoktu, miktari hicbir yerde yazmiyordu, ve
 * Ek A'da satiri yoktu.
 *
 * Bu, tek bir bolumu okurken gorulemeyen turden bir hataydi: §9.3 ile §10'u
 * yan yana koymak gerekiyordu. Test tam olarak o iki bolumu yan yana koyuyor.
 *
 * Cozum: dikim odulu emisyondan degil, dikim butcesinden odeniyor -- topluluk
 * uyesi ortagin isini yapiyor, ortagin parasini aliyor. Tavani C, ve C'yi
 * asamaz: ustunde topluluk dikimi ortak dikiminden pahali olurdu.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { PARAMS, MEASUREMENTS } from "../src/tokenomics.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const doc = readFileSync(
  join(HERE, "..", "..", "Sapling Network", "whitepaper-v2.md"), "utf8");
const flat = doc.replace(/\s+/g, " ");

test("emisyon bolusumu tam %100 ve belge ikisini de yaziyor", () => {
  /* §10'daki bolusum. Ucuncu bir dilim acilirsa bu test kirmizi olur ve
     §9.3'teki "emisyondan degil" ifadesi yeniden okunur. */
  assert.ok(flat.includes("75% of the period's emission; 25% is reserved for tree yield"),
    "§10'daki 75/25 bolusumu degismis - §9.3'teki kaynak ifadesi gozden gecirilmeli");
});

test("dikim odulunun kaynagi yazili, ve emisyon degil", () => {
  assert.ok(flat.includes("Planting rewards — from the planting budget, not from emission"),
    "dikim odulunun kaynagi belgede yazmiyor");
  assert.ok(flat.includes("Tree yield — from emission"),
    "agac getirisinin kaynagi belgede yazmiyor");

  /* Eski hali "ikisi de topluluk odul havuzundan" diyordu. Geri gelirse
     D5 celiskisi de geri gelir. */
  assert.ok(!flat.includes("both are paid from the community reward pool"),
    "iki odulun ayni havuzdan geldigi ifadesi geri gelmis - D5 celiskisi");
});

test("dikim odulu tavani C, ve modeldeki C ile ayni", () => {
  const C = MEASUREMENTS.partnerCostUsd.value;
  assert.ok(flat.includes("can never exceed C"),
    "tavanin C oldugu belgede yazmiyor");
  assert.ok(flat.includes("**$" + C.toFixed(2) + " today**"),
    "tavanin bugunku degeri belgede yok: $" + C.toFixed(2));
});

test("Ek A'da dikim odulunun satiri var", () => {
  assert.ok(/\| \*\*R\*\* \|/.test(doc), "R sembolu Ek A'da yok");
  const C = MEASUREMENTS.partnerCostUsd.value;
  assert.ok(flat.includes("≤ $" + C.toFixed(2) + " (= C)"),
    "Ek A'daki R degeri C ile baglanmamis");
});

test("havuzun adi artik dikim odulunu kapsamiyor", () => {
  /* §6.1 havuzu "staking + Plant-to-Earn" diye adlandiriyordu; Plant-to-Earn
     §9'un tamami, yani dikim odulunu de icine aliyordu. Havuzda ona pay
     olmadigi icin ad yaniltiyordu. */
  assert.ok(!flat.includes("Community rewards (staking + Plant-to-Earn)"),
    "havuz adi yine dikim odulunu kapsiyor gibi duruyor");
  assert.ok(flat.includes("Community rewards (staking + tree yield)"),
    "havuzun yeni adi belgede yok");
});

test("tavanin ustunde odeme yapmanin anlamsizligi yazili", () => {
  /* Sinirin GEREKCESI de yazili olmali: C'nin ustunde topluluk dikimi ortak
     dikiminden pahali olur, yani yapma sebebi kalmaz. Gerekce silinirse
     tavan keyfi bir sayiya doner. */
  assert.ok(flat.includes("community planting would cost more than partner planting"),
    "tavanin gerekcesi belgede yazmiyor");
});

test("emisyondan pay ayirmama karari ve sebebi belgede", () => {
  assert.ok(flat.includes("Why not a slice of emission"),
    "reddedilen alternatif belgede anlatilmiyor");
  assert.ok(flat.includes("would sit unearned for years"),
    "emisyon diliminin neden reddedildigi yazmiyor");
});
