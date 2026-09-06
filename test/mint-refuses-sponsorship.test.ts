/**
 * Sertifika basan hicbir betik sponsorship kaydindan basmamali.
 *
 * Sponsorship "para odendi" demek, "agac dikildi" demek degil. Sema bunu
 * biliyor: kayit `plantedAt` tasiyamiyor, kademe almiyor, sayaca girmiyor.
 * Ama `assertValid` onu GECERLI sayiyor -- cunku gecerli. Basim betiginin
 * kaydi okuyup "gecerli, devam" demesi bu yuzden yetmiyordu.
 *
 * Delik neden onemli: partneri fonladiktan sonra fiziksel dikime kadar
 * gecen haftalarda diskteki tek kayit o sponsorship kaydi oluyor. Insanin
 * betigi ona dogrultmasi icin en musait an tam orasi. Bassaydi, dikilmemis
 * agaclar icin sertifika cikardi -- sponsorship turunun engellemek icin
 * var oldugu seyin ta kendisi.
 *
 * anchor-batch.ts zaten reddediyordu; red her basan betige ait.
 *
 * Bu bir KAYNAK kontrolu, davranis kontrolu degil: betik acilirken DAS ucu
 * istiyor, yani onu alt surec olarak kosmak testi aga bagimli kilardi.
 * Kontrol ettigi sey dar ama dogru: korumanin orada oldugu ve basimdan
 * ONCE geldigi. Davranisin kendisi elle dogrulandi -- sponsorship kaydi
 * cikis kodu 1 veriyor, dikim kaydi gecip siparisleri okumaya devam ediyor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const scriptPath = (name: string) => join(HERE, "..", "scripts", name);

/** Sertifika ya da rozet basan, kaydi dosyadan okuyan betikler. */
const BASANLAR = ["fulfill-orders.ts", "anchor-batch.ts"];

for (const name of BASANLAR) {
  test(`${name} sponsorship kaydindan basmayi reddediyor`, () => {
    const src = readFileSync(scriptPath(name), "utf8");

    const guard = /record\.kind === "sponsorship"/;
    assert.match(src, guard, `${name} icinde sponsorship kontrolu yok`);

    /* Korumanin YERI onemli: basimdan sonra gelirse hicbir sey engellemez.
       Import satirlari once ayiklaniyor -- ilk yazdigimda ayiklamamistim ve
       test `mintV1`i dosyanin basindaki import'ta buluyordu, yani koruma
       nereye konursa konsun "sonra geliyor" diyordu. Yanlis seyi olcen bir
       test, olcmeyen bir testten daha kotu: kirmizi da yanlis, yesil de. */
    const govde = src.replace(/^import[^;]*;/gm, (m) => " ".repeat(m.length));

    const guardAt = govde.search(guard);
    const mintAt = govde.search(/\bmint(ToCollectionV1|V1)\s*\(/);
    if (mintAt >= 0) {
      assert.ok(guardAt >= 0 && guardAt < mintAt,
        `${name}: sponsorship kontrolu basim cagrisindan SONRA geliyor`);
    }
  });
}

test("mint-badges kayit dosyasi almiyor - almadigi icin bu delik onda yok", () => {
  /* Rozetler odeme memolarindan basiliyor, bir parti kaydindan degil.
     Kayit okumaya baslarsa ayni korumaya ihtiyaci olur; bu test o gunu
     fark etsin diye burada. */
  const src = readFileSync(scriptPath("mint-badges.ts"), "utf8");
  assert.ok(!/readFileSync\(\s*recordPath/.test(src),
    "mint-badges artik kayit okuyor - sponsorship korumasi eklenmeli");
});
