// needs: site, records
/**
 * Tarayicidaki kanonikleştirme ile buradaki ayni sonucu vermeli.
 *
 * /verify sayfasi hash'i tarayicida hesapliyor, cunku sayfanin butun iddiasi
 * hicbir sey icin bize guvenmemesi -- hesabi bize yaptirirsa o iddia coker.
 * Ama bu, ayni kuralin IKI yerde yasamasi demek.
 *
 * Ayrisirlarsa hata sessiz olur ve tam ters yonde yanlis olur: sayfa, hic
 * dokunulmamis saglam bir kaydi "degistirilmis" diye kirmizi gosterir. Yani
 * bozulma, guveni artirmasi gereken aracin insanlari yanlis yere korkutmasi
 * seklinde ortaya cikar. Test iki uygulamayi gercek kayitlar uzerinde
 * karsilastiriyor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { canonicalize as tsCanonicalize } from "../src/canonical.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const PAGE = join(HERE, "..", "..", "Sapling Network", "sapling-v6", "verify", "index.html");
const RECORDS = join(HERE, "..", "records");

/** Sayfadaki isaretli blogu cikar ve calistirilabilir hale getir. */
function browserCanonicalize(): (v: unknown) => string {
  const html = readFileSync(PAGE, "utf8");
  const a = html.indexOf("CANONICAL-BEGIN");
  const b = html.indexOf("CANONICAL-END");
  assert.ok(a > 0 && b > a, "sayfada CANONICAL-BEGIN/END isaretcileri yok");

  // Isaretciden sonraki ilk yorum kapanisindan itibaren al.
  const from = html.indexOf("*/", a) + 2;
  const src = html.slice(from, html.lastIndexOf("/*", b));
  assert.ok(src.includes("function canonicalize"), "blokta canonicalize bulunamadi");

  const make = new Function(src + "\nreturn canonicalize;");
  return make() as (v: unknown) => string;
}

const jsCanonicalize = browserCanonicalize();

test("sayfadaki blok cikarilip calistirilabiliyor", () => {
  assert.equal(typeof jsCanonicalize, "function");
});

test("gercek kayitlarda iki uygulama ayni bayti veriyor", () => {
  const files = readdirSync(RECORDS).filter((f) => f.endsWith(".json"));
  assert.ok(files.length > 0, "records/ bos - test hicbir sey kanitlamaz");
  for (const f of files) {
    const rec = JSON.parse(readFileSync(join(RECORDS, f), "utf8"));
    assert.equal(jsCanonicalize(rec), tsCanonicalize(rec), `${f} iki uygulamada farkli`);
  }
});

test("kenar durumlarda da ayni", () => {
  const cases: unknown[] = [
    {},
    [],
    null,
    { b: 1, a: 2 },                          // anahtar siralamasi
    { z: [3, 1, 2] },                        // dizi sirasi KORUNUR
    { "ç": "ü", "a": "b" },        // ascii disi anahtar
    { s: 'tirnak " ve ters bolu \\ ' },      // kacis
    { n: 0, neg: -0, big: 1e21, frac: 0.1 }, // sayi bicimleri
    { nested: { deep: { deeper: [{ k: true }, null] } } },
    { skip: undefined, keep: 1 },            // undefined atlanir
  ];
  for (const c of cases) {
    assert.equal(jsCanonicalize(c), tsCanonicalize(c), JSON.stringify(c));
  }
});

test("ikisi de ayni seyleri reddediyor", () => {
  for (const bad of [Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => jsCanonicalize({ x: bad }), "tarayici kabul etti: " + String(bad));
    assert.throws(() => tsCanonicalize({ x: bad }), "typescript kabul etti: " + String(bad));
  }
  const cycle: Record<string, unknown> = {};
  cycle.self = cycle;
  assert.throws(() => jsCanonicalize(cycle));
  assert.throws(() => tsCanonicalize(cycle));
});
