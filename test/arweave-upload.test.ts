/**
 * Manifest davranisi.
 *
 * Bu dosyanin varlik sebebi tek bir tehlike: ayni icerigi iki kez yuklemek
 * iki farkli txid uretir, ve ikinci id ise yaramaz -- basilmis sertifikalar
 * birincisini gosteriyor. Manifest bunu icerik hash'iyle onluyor.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readManifest, writeManifest, alreadyUploaded, manifestPath } from "../src/arweave-upload.ts";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "sap-"));
const bytes = (s: string) => new TextEncoder().encode(s);

test("manifest yoksa bos donuyor", () => {
  assert.deepEqual(readManifest(tmp()), {});
});

test("yazilan manifest geri okunuyor", () => {
  const d = tmp();
  const m = { "a.json": { url: "https://arweave.net/x", sha256: "aa", uploadedAt: "2026-08-30" } };
  writeManifest(d, m);
  assert.deepEqual(readManifest(d), m);
});

/* Bozuk manifest bos manifestten AYIRT EDILMELI: bos "henuz yuklenmedi"
   demek ve zaten kalici olan dosyalari yeniden yukletir, yani eski
   sertifikalara yeni adres dagitir. */
test("bozuk manifest sessizce bos sayilmiyor", () => {
  const d = tmp();
  fs.writeFileSync(manifestPath(d), "{ bozuk");
  assert.throws(() => readManifest(d), /cannot be parsed/);
});

test("degismeyen dosya yeniden yuklenmiyor", async () => {
  const { sha256 } = await import("../src/hash.ts");
  const b = bytes('{"name":"x"}');
  const m = { "a.json": { url: "https://arweave.net/x", sha256: sha256(b), uploadedAt: "" } };
  assert.ok(alreadyUploaded(m, "a.json", b), "ayni icerik yeniden yuklenmemeli");
});

test("icerik degisince yeniden yukleniyor", async () => {
  const { sha256 } = await import("../src/hash.ts");
  const m = { "a.json": { url: "https://arweave.net/x", sha256: sha256(bytes("eski")), uploadedAt: "" } };
  assert.equal(alreadyUploaded(m, "a.json", bytes("yeni")), null);
});

test("manifestte olmayan dosya yeni sayiliyor", () => {
  assert.equal(alreadyUploaded({}, "yok.json", bytes("x")), null);
});
