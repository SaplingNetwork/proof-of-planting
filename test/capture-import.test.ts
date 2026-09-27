/* Masada ice aktarma: zincir + her fotografin boyutu ve hash'i.
   Sorunlu paket hicbir dosya yazdirmaz; zip'teki ya da capture.json'daki
   adlar guvenilmez, "../" iceren ad asla disari yazilmaz. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { zipSync } from "fflate";

import { CAPTURE_SCHEMA, appendCapture, openPackage, sealPackage, type CapturePackage, type Hasher } from "../src/capture.ts";
import { importZip } from "../src/capture-import.ts";
import { verifyEd25519 } from "../src/ed25519.ts";

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const HERE = dirname(fileURLToPath(import.meta.url));
const T = (s: number) => `2026-11-11T08:00:${String(s).padStart(2, "0")}.000Z`;
const bytes = (s: string) => new TextEncoder().encode(s);

async function sealed(photos: Record<string, string>): Promise<CapturePackage> {
  let pkg = await openPackage({
    schema: CAPTURE_SCHEMA, sessionId: "3f2a9c1e-0000-4000-8000-000000000001", createdAt: T(0), mode: "plot",
    species: "Pinus brutia", site: "test", device: { os: "android", osVersion: "15", app: "1.0.0" },
  }, hash);
  let i = 0;
  for (const [file, content] of Object.entries(photos)) {
    const b = bytes(content);
    pkg = await appendCapture(pkg, {
      photo: { file, sha256: await hash(b), bytes: b.length }, capturedAt: T(++i),
      fix: { lat: 41.1, lon: 28.4, accuracy: 5, altitude: null, heading: null, mocked: false, fixAt: T(i) },
    }, hash);
  }
  return sealPackage(pkg, { closedAt: T(50), track: [] }, hash);
}

const zipOf = (pkg: CapturePackage, files: Record<string, string>) =>
  zipSync({ "capture.json": bytes(JSON.stringify(pkg)), ...Object.fromEntries(Object.entries(files).map(([k, v]) => [k, bytes(v)])) });

test("temiz paket: sorun yok, capture.json ve adlandirilan fotograflar yazilacak", async () => {
  const photos = { "p001.jpg": "one", "p002.jpg": "two" };
  const r = await importZip(zipOf(await sealed(photos), photos), hash);
  assert.deepEqual(r.problems, []);
  assert.deepEqual([...r.files.keys()].sort(), ["capture.json", "p001.jpg", "p002.jpg"]);
});

test("degistirilmis, eksik ya da boyutu farkli fotograf: sorun, hicbir dosya yazilmaz", async () => {
  const pkg = await sealed({ "p001.jpg": "one", "p002.jpg": "two" });
  const r = await importZip(zipOf(pkg, { "p001.jpg": "onE" }), hash);
  assert.ok(r.problems.some((p) => /p001.jpg does not match its sha256/.test(p)), JSON.stringify(r.problems));
  assert.ok(r.problems.some((p) => /p002.jpg is missing/.test(p)), JSON.stringify(r.problems));
  assert.equal(r.files.size, 0);
  const r2 = await importZip(zipOf(pkg, { "p001.jpg": "one!", "p002.jpg": "two" }), hash);
  assert.ok(r2.problems.some((p) => /p001.jpg is 4 bytes, the chain says 3/.test(p)), JSON.stringify(r2.problems));
});

test("zincirin adlandirmadigi dosya: uyari, yazilmaz", async () => {
  const photos = { "p001.jpg": "one" };
  const r = await importZip(zipOf(await sealed(photos), { ...photos, "../../evil.sh": "x", "notes.txt": "hi" }), hash);
  assert.deepEqual(r.problems, []);
  assert.ok(r.warnings.some((w) => /2 file\(s\) in the zip that the chain does not name/.test(w)), JSON.stringify(r.warnings));
  assert.deepEqual([...r.files.keys()].sort(), ["capture.json", "p001.jpg"]);
});

test("capture.json icindeki tehlikeli ad: hash dogru olsa bile sorun, disari yazilmaz", async () => {
  const photos = { "../escape.jpg": "one" };
  const r = await importZip(zipOf(await sealed(photos), photos), hash);
  assert.ok(r.problems.some((p) => /unsafe file name "..\/escape.jpg"/.test(p)), JSON.stringify(r.problems));
  assert.equal(r.files.size, 0);
});

test("zip degil / capture.json yok / bozuk JSON / paket olmayan JSON: cokmeden sorun", async () => {
  for (const [input, re] of [
    [bytes("not a zip"), /not a readable zip/],
    [zipSync({ "a.txt": bytes("x") }), /capture.json is missing/],
    [zipSync({ "capture.json": bytes("{oops") }), /not valid JSON/],
    [zipSync({ "capture.json": bytes("{}") }), /not a capture package|problem|unsafe session id/],
  ] as const) {
    const r = await importZip(input, hash);
    assert.ok(r.problems.some((p) => re.test(p)), `${re}: ${JSON.stringify(r.problems)}`);
    assert.equal(r.files.size, 0);
  }
});

const APP_ZIP = join(HERE, "..", "..", "sapling-field", "src", "field", "zip.ts");
test("uctan uca: telefonun zip yazicisinin urettigi paket masada temiz aciliyor",
  { skip: existsSync(APP_ZIP) ? false : `saha uygulamasi bulunamadi: ${APP_ZIP}` }, async () => {
    const { writeZip } = await import(pathToFileURL(APP_ZIP).href);
    const photos = { "p001.jpg": "one", "p001b.jpg": "one-b" };
    const pkg = await sealed({ "p001.jpg": "one" });
    const b = bytes("one-b");
    pkg.entries[0].burst = { file: "p001b.jpg", sha256: await hash(b), bytes: b.length, afterMs: 400 };
    // burst eklenince zincir degisir; paketi yeniden kur
    const rebuilt = await sealPackage(
      await appendCapture(await openPackage(pkg.header, hash), (({ seq, prev, ...rest }) => rest)(pkg.entries[0]), hash),
      { closedAt: T(50), track: [] }, hash);
    const chunks: Uint8Array[] = [];
    await writeZip(
      [{ name: "capture.json", read: async () => bytes(JSON.stringify(rebuilt)) },
       ...Object.entries(photos).map(([name, v]) => ({ name, read: async () => bytes(v) }))],
      (c: Uint8Array) => chunks.push(c));
    const all = new Uint8Array(chunks.reduce((n, c) => n + c.length, 0));
    let o = 0; for (const c of chunks) { all.set(c, o); o += c.length; }
    const r = await importZip(all, hash);
    assert.deepEqual(r.problems, []);
    assert.deepEqual([...r.files.keys()].sort(), ["capture.json", "p001.jpg", "p001b.jpg"]);
  });

test("sahte imzali paket ice aktarilmiyor", async () => {
  const photos = { "p001.jpg": "one" };
  const pkg = await sealed(photos);
  const forged = { ...pkg, signature: { wallet: "11111111111111111111111111111111", message: "x", signature: "3xYz" } };
  forged.signature.message = (await import("../src/capture.ts")).signingMessage(pkg);
  const r = await importZip(zipOf(forged, photos), hash, verifyEd25519);
  assert.ok(r.problems.some((p) => /signature does not verify/.test(p)), JSON.stringify(r.problems));
  assert.equal(r.files.size, 0);
});
