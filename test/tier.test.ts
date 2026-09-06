/**
 * Kanit kademesi: hesaplanir, atanmaz.
 *
 * §13.2 bir agacin sayilmasi icin tam zinciri VE ortak sertifikasini
 * istiyordu. Ortak isinin cogunda bu ulasilamaz: agaclarimiz baskasinin
 * dikiminin payi oluyor ve payin kendi fotografi olmuyor. Secim, kimsenin
 * karsilayamadigi bir kural ile dikilirken yaninda durdugumuz partiyi bir
 * makbuzla ayni kefeye koyan bir kural arasindaydi.
 *
 * Kademe ucuncu yol: partiler kapida durdurulmuyor, notlandiriliyor; sayac da
 * notlari TOPLAMIYOR. Toplamak isteyen okuyucu toplar -- mesele bizim
 * toplamamamiz.
 *
 * Bu dosyanin asil isi tek bir ozelligi korumak: kayitta insan yargisiyla
 * doldurulan tek alan (`allocated`) kademeyi yalnizca DUSUREBILIR. Yanlis
 * doldurulmasi bizi oldugumuzdan kotu gosterebilir, iyi gosteremez.
 */
import { test } from "node:test";
import assert from "node:assert/strict";

import { evidenceTier, validate, type BatchRecord, type Partner } from "../src/schema.ts";

const photo = { type: "photo" as const, sha256: "a".repeat(64), uri: "https://arweave.net/p" };
const cert = { type: "certificate" as const, sha256: "b".repeat(64), uri: "https://arweave.net/c" };

const site = { lat: 36.8, lon: 30.7, precision: "site" as const };
const plot = { lat: 36.8, lon: 30.7, precision: "plot" as const };
const region = { lat: -4.79, lon: 38.29, precision: "region" as const };

const planter: Partner = { name: "TEMA", role: "planting" };
const verifier: Partner = { name: "Orman Isletme", role: "verification" };
const selfVerifier: Partner = { name: "TEMA", role: "verification" };

function rec(over: Partial<BatchRecord> = {}): BatchRecord {
  return {
    schema: "proof-of-planting/v1",
    batchId: "SAP-T",
    treeCount: 100,
    species: "Pinus brutia",
    plantedAt: "2026-11-15",
    location: site,
    partners: [planter, verifier],
    evidence: [photo],
    ...over,
  } as BatchRecord;
}

test("en yuksek kademe: bagimsiz dogrulayici + fotograf + saha", () => {
  assert.equal(evidenceTier(rec()), "witnessed");
  assert.deepEqual(validate(rec()), []);
});

test("bagimsiz dogrulayici yoksa witnessed olamaz", () => {
  assert.equal(evidenceTier(rec({ partners: [planter] })), "documented");
  /* Ayni taraf hem diker hem dogrularsa sema zaten kaydi reddediyor; kademe
     de onu witnessed saymiyor. Iki savunma, ayni sey icin. */
  assert.equal(evidenceTier(rec({ partners: [planter, selfVerifier] })), "documented");
});

test("fotograf yoksa witnessed olamaz ama kayit gecerli", () => {
  const r = rec({ evidence: [cert] });
  assert.deepEqual(validate(r), []);
  assert.equal(evidenceTier(r), "documented");
});

test("bolge koordinati allocated demektir", () => {
  /* Bir bolgenin koordinati bizim agaclarimizi isaret edemez -- `allocated`in
     tarif ettigi sorunun aynisi, kaydin kendisinden cikarilmis hali. */
  assert.equal(evidenceTier(rec({ location: region })), "allocated");
  assert.equal(evidenceTier(rec({ location: undefined })), "allocated");
});

test("plot da saha kadar kesin sayilir", () => {
  assert.equal(evidenceTier(rec({ location: plot })), "witnessed");
});

test("sponsorship kademesizdir", () => {
  const s = rec({ kind: "sponsorship", plantedAt: undefined, fundedAt: "2026-09-05",
    location: undefined, evidence: [cert] });
  assert.equal(evidenceTier(s), null,
    "sponsorship'e kademe verilirse girmemesi gereken bir sayima davet edilmis olur");
});

/* ------------------------------------------------------------------ ozellik */

test("allocated kademeyi ASLA yukseltmez", () => {
  /* Bu testin varlik sebebi: `allocated` kayittaki tek yargi alani. Yanlis
     doldurulabilir. O yuzden yanlisin YONU onemli -- bizim aleyhimize olmali.
     Butun anlamli kombinasyonlarda, alani isaretlemek sonucu ya ayni birakir
     ya kotulestirir; hicbirinde iyilestirmez. */
  const RANK = { witnessed: 3, documented: 2, allocated: 1 } as const;
  const locations = [site, plot, region, undefined];
  const partnerSets = [[planter, verifier], [planter], [planter, selfVerifier], []];
  const evidences = [[photo], [cert], [photo, cert]];

  let checked = 0;
  for (const location of locations) {
    for (const partners of partnerSets) {
      for (const evidence of evidences) {
        const base = rec({ location, partners, evidence });
        const off = evidenceTier(base)!;
        const on = evidenceTier({ ...base, allocated: true })!;
        assert.ok(
          RANK[on] <= RANK[off],
          `allocated=true kademeyi ${off} -> ${on} diye YUKSELTTI`,
        );
        assert.equal(on, "allocated", "allocated=true her zaman allocated vermeli");
        checked++;
      }
    }
  }
  assert.ok(checked >= 40, `yalnizca ${checked} kombinasyon denendi`);
});

test("allocated=false hicbir seyi yukseltmez", () => {
  /* Alanin yoklugu ile acikca false olmasi ayni anlama gelmeli: karar
     kayittan cikarilir, beyandan degil. */
  for (const location of [site, region, undefined]) {
    for (const partners of [[planter, verifier], [planter]]) {
      const base = rec({ location, partners });
      assert.equal(evidenceTier({ ...base, allocated: false }), evidenceTier(base));
    }
  }
});
