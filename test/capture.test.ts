/**
 * Saha zinciri (proof-of-planting/capture/v1).
 *
 * Telefon her fotografin hash'ini cekildigi anda hesaplar ve her kaydi bir
 * oncekine baglar. Bu testler zincirin kurcalamayi gercekten yakaladigini,
 * ve uygulamadaki kopyanin standarttaki dosyayla BIREBIR ayni oldugunu sinar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CAPTURE_SCHEMA, openPackage, appendCapture, verifyPackage, signingMessage,
  type CaptureHeader, type CapturePackage, type Hasher,
} from "../src/capture.ts";

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const HERE = dirname(fileURLToPath(import.meta.url));

const header = (mode: "tree" | "plot" = "tree"): CaptureHeader => ({
  schema: CAPTURE_SCHEMA, sessionId: "test-session", createdAt: "2026-11-11T08:00:00.000Z",
  mode, species: "Pinus brutia", site: "test site",
  device: { os: "android", osVersion: "15", app: "0.1.0" },
});

const photo = (n: number) => new TextEncoder().encode(`photo-bytes-${n}`);

async function build(n: number, mode: "tree" | "plot" = "tree") {
  let pkg = await openPackage(header(mode), hash);
  const files = new Map<string, Uint8Array>();
  for (let i = 1; i <= n; i++) {
    const bytes = photo(i);
    const file = `photo-${String(i).padStart(3, "0")}.jpg`;
    files.set(file, bytes);
    pkg = await appendCapture(pkg, {
      photo: { file, sha256: await hash(bytes), bytes: bytes.length },
      capturedAt: `2026-11-11T08:${String(10 + i).padStart(2, "0")}:00.000Z`,
      fix: { lat: 41.1 + i / 1e5, lon: 28.4, accuracy: 6, altitude: null, heading: null, mocked: false,
             fixAt: `2026-11-11T08:${String(10 + i).padStart(2, "0")}:00.000Z` },
      ...(mode === "tree" ? { tree: i } : {}),
    }, hash);
  }
  const bytesOf = async (f: string) => files.get(f) ?? null;
  return { pkg, files, bytesOf };
}

const clone = (p: CapturePackage): CapturePackage => JSON.parse(JSON.stringify(p));

test("saglam bir paket sorunsuz dogrulaniyor", async () => {
  const { pkg, bytesOf } = await build(5);
  const r = await verifyPackage(pkg, hash, bytesOf);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.warnings, []);
});

test("bir fotografi degistirmek yakalaniyor", async () => {
  const { pkg, files, bytesOf } = await build(3);
  files.set("photo-002.jpg", new TextEncoder().encode("photo-bytes-X"));
  const r = await verifyPackage(pkg, hash, bytesOf);
  assert.ok(r.problems.some((p) => /entry 2: photo/.test(p)), JSON.stringify(r.problems));
});

test("bir kaydi silmek, eklemek ya da sirasini degistirmek yakalaniyor", async () => {
  const { pkg } = await build(4);

  const dropped = clone(pkg); dropped.entries.splice(1, 1);
  assert.ok((await verifyPackage(dropped, hash)).problems.length > 0, "silme yakalanmadi");

  const swapped = clone(pkg); [swapped.entries[1], swapped.entries[2]] = [swapped.entries[2], swapped.entries[1]];
  assert.ok((await verifyPackage(swapped, hash)).problems.length > 0, "yer degistirme yakalanmadi");

  const truncated = clone(pkg); truncated.entries.pop();
  assert.ok((await verifyPackage(truncated, hash)).problems.some((p) => /head/.test(p)), "sondan kesme yakalanmadi");
});

test("bir kaydin konumunu sonradan oynatmak yakalaniyor", async () => {
  const { pkg } = await build(3);
  const moved = clone(pkg); moved.entries[1].fix!.lat += 0.5;
  const r = await verifyPackage(moved, hash);
  assert.ok(r.problems.some((p) => /entry 3: does not link/.test(p) || /head/.test(p)), JSON.stringify(r.problems));
});

test("basligi degistirmek (tur, saha) yakalaniyor", async () => {
  const { pkg } = await build(2);
  const edited = clone(pkg); edited.header.species = "Quercus robur";
  assert.ok((await verifyPackage(edited, hash)).problems.some((p) => /entry 1: does not link/.test(p)));
});

test("sahte konum bayragi ve zayif konum uyari olarak gorunuyor, sorun olarak degil", async () => {
  /* Taklit konum paketi gecersiz yapmaz -- karar inceleyenin. Ama gizlenemez. */
  let pkg = await openPackage(header(), hash);
  pkg = await appendCapture(pkg, {
    photo: { file: "a.jpg", sha256: "a".repeat(64), bytes: 1 },
    capturedAt: "2026-11-11T08:10:00.000Z",
    fix: { lat: 41, lon: 28, accuracy: 120, altitude: null, heading: null, mocked: true, fixAt: "2026-11-11T08:05:00.000Z" },
    tree: 1,
  }, hash);
  const r = await verifyPackage(pkg, hash);
  assert.deepEqual(r.problems, []);
  assert.ok(r.warnings.some((w) => /MOCKED/.test(w)));
  assert.ok(r.warnings.some((w) => /accuracy 120/.test(w)));
  assert.ok(r.warnings.some((w) => /300 s old/.test(w)));
});

test("agac modunda agac numaralari sirali olmak zorunda", async () => {
  const { pkg } = await build(3);
  const bad = clone(pkg); bad.entries[2].tree = 7;
  assert.ok((await verifyPackage(bad, hash)).problems.some((p) => /tree number/.test(p)));
});

test("imza mesaji fon hareket ettirmedigini ilk satirlarda soyluyor ve paketin basina bagli", async () => {
  const { pkg } = await build(2);
  const m = signingMessage(pkg);
  assert.match(m.split("\n")[1], /does not move funds/);
  assert.ok(m.includes(pkg.head));
  const signed = { ...pkg, signature: { wallet: "W", message: m, signature: "S" } };
  assert.deepEqual((await verifyPackage(signed, hash)).problems, []);
  /* Imzadan sonra eklenen kayit imzayi gecersiz kilar. */
  const later = clone(signed); later.head = "0".repeat(64);
  assert.ok((await verifyPackage(later, hash)).problems.length > 0);
});

test("uygulamadaki kopya standarttaki dosyayla birebir ayni", () => {
  /* Telefon ve masa ayni kurallarla dogrulamazsa, telefonun gecerli dedigi
     paketi masa reddeder ya da tersi. Tek kaynak bu dosya; uygulama kopyalar. */
  const root = join(HERE, "..", "..", "sapling-field", "src", "core");
  if (!existsSync(root)) return;   // uygulama bu makinede yoksa atla
  for (const f of ["capture.ts", "canonical.ts"]) {
    const std = readFileSync(join(HERE, "..", "src", f), "utf8").replace(/\r\n/g, "\n");
    const app = readFileSync(join(root, f), "utf8").replace(/\r\n/g, "\n");
    assert.equal(app, std, `sapling-field/src/core/${f} standarttaki kopyadan farkli`);
  }
});
