// needs: site
/**
 * Resmi kanallar -- sitenin soyledigi ile disariya verilen ayni olmali.
 *
 * 23 Eylul 2026: Solscan token sayfasi guncelleme talebini reddetti. Talepte
 * Discord davet linki vardi; sitenin UC yeri "Telegram and Discord are not
 * open yet" diyordu ve §20 "an invitation you did not find here is not ours"
 * diye bitiyordu. Yani kendi sitemize gore Solscan'e verdigimiz link sahteydi.
 * Uzerine /community'de iki "opening soon" kutusu (Solscan'in "guncellenmemis
 * yer tutucu" dedigi sey) ve X hesabi icin dogru olmayan "since 2016".
 *
 * Bir kanal acildiginda degisen yer sayisi: whitepaper tablosu, roadmap
 * satiri, /community metni ve kutusu, ana sayfa CTA'si. Bu test hepsine bakar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KOK = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "Sapling Network");
const SITE = join(KOK, "sapling-v6");

/** Disariya (Solscan, borsalar, listeler) verdigimiz resmi kanallar. */
const RESMI = {
  x: "https://x.com/Sapling_Network",
  discord: "https://discord.gg/4weGg4YsAR",
};

const duz = (t: string) =>
  t.replace(/<[^>]+>/g, " ").replace(/[*_`~]/g, "").replace(/\s+/g, " ");

const belge = readFileSync(join(KOK, "whitepaper-v2.md"), "utf8");
const sayfa = (ad: string) => readFileSync(join(SITE, ad, "index.html"), "utf8");
const tumSayfalar = readdirSync(SITE)
  .filter((d) => existsSync(join(SITE, d, "index.html")))
  .map((d) => ({ ad: d, ham: sayfa(d) }));

test("taranan sayfa var - yoksa asagisi bos yere yesil", () => {
  assert.ok(tumSayfalar.length >= 10, "yalnizca " + tumSayfalar.length + " sayfa");
});

test("her resmi kanal whitepaper §20 tablosunda ve /community'de link olarak var", () => {
  for (const [ad, url] of Object.entries(RESMI)) {
    assert.ok(belge.includes("](" + url + ")"), ad + " §20'de link olarak yok");
    assert.ok(sayfa("community").includes('href="' + url + '"'), ad + " /community'de link olarak yok");
  }
});

test("acik bir kanal hicbir yerde 'acilmadi' diye gecmiyor", () => {
  const suclu: string[] = [];
  for (const { ad, ham } of [...tumSayfalar, { ad: "whitepaper-v2.md", ham: belge }]) {
    const t = duz(ham);
    /* Dar desen bilerek: "X and Discord live; Telegram not open" gecerli bir
       cumle, ve genis bir pencere onu da yakaliyordu. */
    if (/discord (is |are )?(not (open|live|yet)|opening soon)/i.test(t)) suclu.push(ad);
    if (/telegram and discord (are )?not open/i.test(t)) suclu.push(ad);
  }
  assert.deepEqual(suclu, [], "Discord acik ama su yerler kapali diyor: " + suclu.join(", "));
});

test("sitede 'opening soon' yer tutucusu yok", () => {
  const suclu = tumSayfalar.filter((s) => /opening soon|coming soon/i.test(duz(s.ham))).map((s) => s.ad);
  assert.deepEqual(suclu, [], "yer tutucu kalmis: " + suclu.join(", "));
});

test("X hesabi icin dogrulanamayan bir kurulus yili yazmiyor", () => {
  /* Hesap 2026'da sifirdan acildi. X profili katilma tarihini gosterir;
     sitenin baska bir yil yazmasi, inceleyen birinin ilk gorecegi celiskidir. */
  const suclu = tumSayfalar.filter((s) => /since 20(0|1)\d/i.test(duz(s.ham))).map((s) => s.ad);
  assert.deepEqual(suclu, [], "'since 20xx' geri gelmis: " + suclu.join(", "));
});
