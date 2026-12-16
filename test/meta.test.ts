// needs: site
/**
 * Link onizlemesi -- sayfanin kendisinin tasidigi uyarilari tasimaz.
 *
 * 26 Eylul 2026: ana sayfanin meta aciklamasi (description, og, twitter)
 * "staking up to 14% APY" diyordu. Sayfanin icinde ayni rakamin yaninda
 * "Rates are caps, not guarantees" ve "Staking opens at TGE" yaziyor; meta
 * aciklamasi bu iki cumleyi dusurup yalniz rakami tasiyordu. Discord,
 * Telegram, LinkedIn ve Google onizlemeleri yalnizca meta'yi gosterir --
 * yani sitenin en cok okunan cumlesi, uyarisiz bir getiri vaadiydi.
 *
 * Kural: bir onizleme metni, sayfanin uyarisiyla birlikte okunmadan dogru
 * olmali. Getiri orani oraya hic girmez.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SITE = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "Sapling Network", "sapling-v6");
const META = /<meta\s+(?:name|property)="(?:description|og:description|twitter:description|og:title|twitter:title)"\s+content="([^"]*)"/gi;

const sayfalar = readdirSync(SITE)
  .filter((d) => existsSync(join(SITE, d, "index.html")))
  .map((d) => ({ ad: d, meta: [...readFileSync(join(SITE, d, "index.html"), "utf8").matchAll(META)].map((m) => m[1]) }));

test("meta aciklamasi olan sayfa var - yoksa asagisi bos yere yesil", () => {
  assert.ok(sayfalar.filter((s) => s.meta.length > 0).length >= 10);
});

test("hicbir onizleme metni getiri orani vaat etmiyor", () => {
  const suclu = sayfalar.flatMap((s) =>
    s.meta.filter((m) => /\bAPY\b|\bAPR\b|\d+\s*%\s*(yield|return|apy|apr)|earn up to/i.test(m)).map((m) => s.ad + ": " + m));
  assert.deepEqual(suclu, [], "onizlemede getiri orani: " + suclu.join(" | "));
});

test("onizleme henuz olmayan bir urunu calisiyormus gibi anlatmiyor", () => {
  /* Staking TGE ile acilacak. "turns staking into trees" gibi simdiki zaman,
     onizlemede sayfadaki "Staking opens at TGE" olmadan okunuyor. */
  const suclu = sayfalar.flatMap((s) =>
    s.meta.filter((m) => /turns staking into|staking rewards? (are|is) paid/i.test(m)).map((m) => s.ad + ": " + m));
  assert.deepEqual(suclu, [], suclu.join(" | "));
});
