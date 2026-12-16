// needs: records
/**
 * Cipa memo bicimi.
 *
 * Bu dosyanin varlik sebebi: yazan (anchor-batch) ile okuyan (verify-record ve
 * /verify sayfasi) ayri programlar. Bicim ayrisirsa hata SESSIZ olur -- cipayi
 * bulamayan bir dogrulayici ile hic cipalanmamis bir parti ekranda ayni gorunur.
 * Gidis-donus testi tam da bunu yakaliyor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { ANCHOR_TAG, anchorMemo, parseAnchorMemo, anchorMatches } from "../src/anchor.ts";
import { recordHash } from "../src/hash.ts";
import type { BatchRecord } from "../src/schema.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const rec: BatchRecord = JSON.parse(
  readFileSync(join(HERE, "..", "records", "DEVNET-DEMO-001.json"), "utf8"),
);

test("gidis-donus: uretilen memo geri okunabiliyor", () => {
  /* Desen ANCHOR_TAG'den ayri yaziliyor (regex sabiti, kacis katmani olmasin
     diye). Biri degisip digeri kalirsa bu test kirilir -- ilk yazisinda tam
     bu ayrisma vardi ve dosya kendi urettigi memoyu okuyamiyordu. */
  const back = parseAnchorMemo(anchorMemo(rec));
  assert.ok(back, "kendi urettigi memo ayristirilamadi");
  assert.equal(back.batchId, rec.batchId);
  assert.equal(back.hash, recordHash(rec));
});

test("memo ANCHOR_TAG ile basliyor", () => {
  assert.ok(anchorMemo(rec).startsWith(ANCHOR_TAG));
});

test("baska turden memolar cipa sayilmiyor", () => {
  assert.equal(parseAnchorMemo("sapling:plant:v1 trees=3 unit=1.5"), null);
  assert.equal(parseAnchorMemo(""), null);
  assert.equal(parseAnchorMemo("hello"), null);
});

test("uzun bir notun icine gomulu cipa kabul edilmiyor", () => {
  assert.equal(parseAnchorMemo("see " + anchorMemo(rec)), null);
  assert.equal(parseAnchorMemo(anchorMemo(rec) + " (test)"), null);
});

test("hash 64 haneli kucuk harf olmali", () => {
  const good = anchorMemo(rec);
  assert.equal(parseAnchorMemo(good.slice(0, -1)), null, "63 hane kabul edildi");
  assert.equal(parseAnchorMemo(good + "a"), null, "65 hane kabul edildi");
  assert.equal(parseAnchorMemo(good.toUpperCase()), null, "buyuk harf kabul edildi");
});

test("anchorMatches iki yani da kontrol ediyor", () => {
  const a = parseAnchorMemo(anchorMemo(rec));
  assert.ok(anchorMatches(a, rec));
  assert.equal(anchorMatches({ batchId: "BASKA-PARTI", hash: a.hash }, rec), false,
    "hash tutuyor diye baska partinin cipasi kabul edildi");
  const tampered = { ...rec, treeCount: rec.treeCount + 1 };
  assert.equal(anchorMatches(a, tampered), false, "degistirilmis kayit eslesti");
});

test("memo bir Solana islemine sigiyor", () => {
  /* Memo programi tek islemde ~566 bayta kadar tasiyor; bunun cok altinda
     kalmali, yoksa uzun bir batchId cipayi imkansiz kilar. */
  assert.ok(anchorMemo(rec).length < 200, anchorMemo(rec).length + " bayt");
});
