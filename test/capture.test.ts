/**
 * Saha zinciri (proof-of-planting/capture/v1).
 *
 * Telefon her fotografin hash'ini cekildigi anda hesaplar ve her kaydi bir
 * oncekine baglar; oturum kapaninca muhur zincirin ucuna eklenir. Bu testler
 * zincirin kurcalamayi gercekten yakaladigini, sahteye karsi onlemlerin eksik
 * oldugunda gizlenemedigini, ve uygulamadaki kopyanin standarttaki dosyayla
 * BIREBIR ayni oldugunu sinar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  CAPTURE_SCHEMA, openPackage, appendCapture, sealPackage, verifyPackage, signingMessage, isTime,
  type CaptureHeader, type CapturePackage, type Hasher, type TrackPoint,
} from "../src/capture.ts";

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const HERE = dirname(fileURLToPath(import.meta.url));

const T = (m: number, s = 0) => `2026-11-11T08:${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}.000Z`;

const header = (mode: "tree" | "plot" = "tree"): CaptureHeader => ({
  schema: CAPTURE_SCHEMA, sessionId: "test-session", createdAt: T(0),
  mode, species: "Pinus brutia", site: "test site",
  device: { os: "android", osVersion: "15", app: "0.1.0" },
  challenge: { code: "K7-42", issuedAt: T(0) },
  clock: { device: T(0), trusted: T(0, 3), source: "test" },
  siteArea: { lat: 41.1, lon: 28.4, radiusM: 150 },
  notice: "2026-10-02",
});

const bytes = (s: string) => new TextEncoder().encode(s);

/** Walking pace along a line: 1 m every 2 s. */
const track = (n: number): TrackPoint[] =>
  Array.from({ length: n }, (_, i) => ({ at: T(10 + Math.floor(i / 30), (i * 2) % 60), lat: 41.1 + i * 9e-6, lon: 28.4, accuracy: 5, mocked: false }));

async function build(n: number, opts: { mode?: "tree" | "plot"; seal?: boolean } = {}) {
  const mode = opts.mode ?? "tree";
  let pkg = await openPackage(header(mode), hash);
  const files = new Map<string, Uint8Array>();
  for (let i = 1; i <= n; i++) {
    const a = bytes(`photo-${i}`), b = bytes(`photo-${i}-burst`);
    const file = `photo-${String(i).padStart(3, "0")}.jpg`, burst = file.replace(".jpg", "-b.jpg");
    files.set(file, a); files.set(burst, b);
    pkg = await appendCapture(pkg, {
      photo: { file, sha256: await hash(a), bytes: a.length },
      burst: { file: burst, sha256: await hash(b), bytes: b.length, afterMs: 500 },
      capturedAt: T(10 + i),
      fix: { lat: 41.1 + i / 1e5, lon: 28.4, accuracy: 6, altitude: null, heading: null, mocked: false, fixAt: T(10 + i) },
      showsChallenge: i === 1 || i === n,
      ...(mode === "tree" ? { tree: i } : {}),
    }, hash);
  }
  if (opts.seal !== false)
    pkg = await sealPackage(pkg, { closedAt: T(59), clock: { device: T(59), trusted: T(59, 2), source: "test" }, track: track(40) }, hash);
  const bytesOf = async (f: string) => files.get(f) ?? null;
  return { pkg, files, bytesOf };
}

const clone = (p: CapturePackage): CapturePackage => JSON.parse(JSON.stringify(p));

test("butun onlemleri tasiyan saglam paket ne sorun ne uyari veriyor", async () => {
  const { pkg, bytesOf } = await build(5);
  const r = await verifyPackage(pkg, hash, bytesOf);
  assert.deepEqual(r.problems, []);
  assert.deepEqual(r.warnings, []);
});

test("bir fotografi ya da ikinci kareyi degistirmek yakalaniyor", async () => {
  const { pkg, files, bytesOf } = await build(3);
  files.set("photo-002.jpg", bytes("sahte"));
  files.set("photo-003-b.jpg", bytes("sahte"));
  const r = await verifyPackage(pkg, hash, bytesOf);
  assert.ok(r.problems.some((p) => /entry 2: photo does not match/.test(p)), JSON.stringify(r.problems));
  assert.ok(r.problems.some((p) => /entry 3: burst does not match/.test(p)), JSON.stringify(r.problems));
});

test("bir kaydi silmek, sirasini degistirmek ya da sondan kesmek yakalaniyor", async () => {
  const { pkg } = await build(4);
  const dropped = clone(pkg); dropped.entries.splice(1, 1);
  assert.ok((await verifyPackage(dropped, hash)).problems.length > 0, "silme");
  const swapped = clone(pkg); [swapped.entries[1], swapped.entries[2]] = [swapped.entries[2], swapped.entries[1]];
  assert.ok((await verifyPackage(swapped, hash)).problems.length > 0, "yer degistirme");
  const cut = clone(pkg); cut.entries.pop();
  assert.ok((await verifyPackage(cut, hash)).problems.some((p) => /head|seal/.test(p)), "sondan kesme");
});

test("konumu ya da basligi sonradan oynatmak yakalaniyor", async () => {
  const { pkg } = await build(3);
  const moved = clone(pkg); moved.entries[1].fix!.lat += 0.5;
  assert.ok((await verifyPackage(moved, hash)).problems.length > 0, "konum");
  const edited = clone(pkg); edited.header.species = "Quercus robur";
  assert.ok((await verifyPackage(edited, hash)).problems.some((p) => /entry 1: does not link/.test(p)), "baslik");
});

test("muhur sonradan degistirilemiyor ve muhurden sonra kayit eklenemiyor", async () => {
  const { pkg } = await build(2);
  const t = clone(pkg); t.seal!.track[3].lat += 1;
  assert.ok((await verifyPackage(t, hash)).problems.some((p) => /tip does not match/.test(p)));
  await assert.rejects(() => appendCapture(pkg, {
    photo: { file: "x.jpg", sha256: "a".repeat(64), bytes: 1 }, capturedAt: T(59, 30), fix: null, tree: 3,
  }, hash), /sealed/);
});

test("oturum kodundan ONCE cekilmis fotograf sorun, kodu gostermeyen oturum uyari", async () => {
  const { pkg } = await build(2);
  const early = clone(pkg); early.header.challenge!.issuedAt = T(30);
  assert.ok((await verifyPackage(early, hash)).problems.some((p) => /before the session code existed/.test(p)));

  const unmarked = clone(pkg); unmarked.entries.forEach((e) => delete e.showsChallenge);
  /* zinciri yeniden kurmak yerine yalnizca uyari metnini dogrula: kurcalanmis
     bir paket zaten sorun verir, burada merak edilen uyarinin varligi */
  assert.ok((await verifyPackage(unmarked, hash)).warnings.some((w) => /not marked on any photo/.test(w)));
});

test("hic onlem tasimayan paket her eksigi ayri ayri soyluyor", async () => {
  let pkg = await openPackage({ ...header(), challenge: undefined, clock: undefined, siteArea: undefined, notice: undefined }, hash);
  pkg = await appendCapture(pkg, {
    photo: { file: "a.jpg", sha256: "a".repeat(64), bytes: 1 }, capturedAt: T(10),
    fix: { lat: 41, lon: 28, accuracy: 120, altitude: null, heading: null, mocked: true, fixAt: T(5) }, tree: 1,
  }, hash);
  const r = await verifyPackage(pkg, hash);
  assert.deepEqual(r.problems, []);
  for (const re of [/no session code/, /no second frame/, /session open: no clock check/, /not sealed/, /MOCKED/, /accuracy 120/, /300 s old/, /no site area/, /no field notice/])
    assert.ok(r.warnings.some((w) => re.test(w)), "eksik uyari: " + re + " / " + JSON.stringify(r.warnings));
});

test("saat kaymasi ve konum izindeki isinlanma uyari olarak gorunuyor", async () => {
  let pkg = await openPackage({ ...header(), clock: { device: T(0), trusted: "2026-11-11T09:00:00.000Z", source: "t" } }, hash);
  const tr = track(10); tr[5] = { ...tr[5], lat: tr[5].lat + 0.5 };  // ~55 km birkac saniyede
  pkg = await sealPackage(pkg, { closedAt: T(59), clock: { device: T(59), trusted: null, source: null }, track: tr }, hash);
  const w = (await verifyPackage(pkg, hash)).warnings;
  assert.ok(w.some((x) => /session open: device clock was 3600 s away/.test(x)), JSON.stringify(w));
  assert.ok(w.some((x) => /session close: no trusted time/.test(x)), JSON.stringify(w));
  assert.ok(w.some((x) => /track jumps 2 time/.test(x)), JSON.stringify(w));
});

test("saha alaninin disinda cekilen fotograf ve iz noktasi uyari veriyor", async () => {
  /* Dogruluk payi icinde kalan nokta disarida sayilmaz: 160 m uzakta ama 20 m
     belirsizlikle 150 m'lik alanin sinirina degiyor. */
  let pkg = await openPackage(header(), hash);
  const shot = async (i: number, lat: number, accuracy: number) => {
    pkg = await appendCapture(pkg, {
      photo: { file: `p${i}.jpg`, sha256: "a".repeat(64), bytes: 1 },
      burst: { file: `p${i}b.jpg`, sha256: "b".repeat(64), bytes: 1, afterMs: 400 },
      capturedAt: T(10 + i), showsChallenge: i === 1 || i === 3, tree: i,
      fix: { lat, lon: 28.4, accuracy, altitude: null, heading: null, mocked: false, fixAt: T(10 + i) },
    }, hash);
  };
  await shot(1, 41.1, 5);                  // merkez
  await shot(2, 41.1 + 160 / 111320, 20);   // 160 m, +/-20 m: sinirda, iceride sayilir
  await shot(3, 41.1 + 2000 / 111320, 5);   // 2 km: disarida
  const tr = track(10); tr[4] = { ...tr[4], lat: 41.2 };
  pkg = await sealPackage(pkg, { closedAt: T(59), clock: { device: T(59), trusted: T(59), source: "t" }, track: tr }, hash);
  const w = (await verifyPackage(pkg, hash)).warnings;
  assert.ok(w.some((x) => /1 shot\(s\) outside the site area: entries 3$/.test(x)), JSON.stringify(w));
  assert.ok(w.some((x) => /1 track point\(s\) outside the site area/.test(x)), JSON.stringify(w));
});

test("dikilebileceginden hizli cekilen agaclar uyari veriyor, alan modunda vermiyor", async () => {
  const fastPkg = async (mode: "tree" | "plot") => {
    let pkg = await openPackage(header(mode), hash);
    for (let i = 1; i <= 6; i++)
      pkg = await appendCapture(pkg, {
        photo: { file: `f${i}.jpg`, sha256: "c".repeat(64), bytes: 1 },
        burst: { file: `f${i}b.jpg`, sha256: "d".repeat(64), bytes: 1, afterMs: 400 },
        capturedAt: T(10, i * 5), showsChallenge: i === 1 || i === 6,   // 5 saniyede bir agac
        fix: { lat: 41.1, lon: 28.4, accuracy: 5, altitude: null, heading: null, mocked: false, fixAt: T(10, i * 5) },
        ...(mode === "tree" ? { tree: i } : {}),
      }, hash);
    return pkg;
  };
  const tw = (await verifyPackage(await fastPkg("tree"), hash)).warnings;
  assert.ok(tw.some((x) => /5 of 5 gaps between trees are under 20 s/.test(x)), JSON.stringify(tw));
  const pw = (await verifyPackage(await fastPkg("plot"), hash)).warnings;
  assert.ok(!pw.some((x) => /gaps between trees/.test(x)), "alan modunda hiz uyarisi cikmamali");
});

test("agac modunda agac numaralari sirali olmak zorunda", async () => {
  const { pkg } = await build(3, { seal: false });
  const bad = clone(pkg); bad.entries[2].tree = 7;
  assert.ok((await verifyPackage(bad, hash)).problems.some((p) => /tree number/.test(p)));
});

test("okunamayan zaman uyarilari susturamiyor: sorun oluyor", async () => {
  /* NaN hicbir esikten buyuk degil: eskiden "capturedAt": "soon" yazan paket hiz,
     saat kaymasi ve iz uyarisi vermeden geciyordu. */
  const { pkg } = await build(4);
  for (const [path, bad] of [["entries.1.capturedAt", "soon"], ["entries.0.fix.fixAt", "2026-02-30T10:00:00.000Z"],
    ["seal.track.3.at", "12:00"], ["seal.clock.trusted", "yesterday"], ["header.clock.device", 1789000000000]] as const) {
    const p = clone(pkg);
    let o: any = p;
    const keys = path.split(".");
    for (const k of keys.slice(0, -1)) o = o[k];
    o[keys[keys.length - 1]] = bad;
    const r = await verifyPackage(p, hash);
    assert.ok(r.problems.some((x) => x.includes("is not a time")), `${path}: ${JSON.stringify(r.problems)}`);
  }
  assert.ok(isTime("2026-11-11T09:00:00.000Z"));
  for (const bad of ["2026-11-11T09:00:00Z", "2026-11-11", "2026-13-01T00:00:00.000Z", "", null, 5]) assert.ok(!isTime(bad), String(bad));
});

test("ayni fotograf iki farkli adla iki agac sayilamiyor", async () => {
  let pkg = await openPackage(header("tree"), hash);
  const a = bytes("one-photo");
  for (let i = 1; i <= 2; i++) {
    const b = bytes(`burst-${i}`);
    pkg = await appendCapture(pkg, {
      photo: { file: `photo-00${i}.jpg`, sha256: await hash(a), bytes: a.length },
      burst: { file: `photo-00${i}-b.jpg`, sha256: await hash(b), bytes: b.length, afterMs: 500 },
      capturedAt: T(20 + i * 2), showsChallenge: true, tree: i,
      fix: { lat: 41.1, lon: 28.4, accuracy: 6, altitude: null, heading: null, mocked: false, fixAt: T(20 + i * 2) },
    }, hash);
  }
  const r = await verifyPackage(pkg, hash);
  assert.ok(r.problems.some((x) => /entry 2: photo is the same photo as entry 1 photo/.test(x)), JSON.stringify(r.problems));
});

test("imza muhurlu pakete, uca baglanir ve fon hareket ettirmedigini soyler", async () => {
  const { pkg } = await build(2);
  const m = signingMessage(pkg);
  assert.match(m.split("\n")[1], /does not move funds/);
  assert.ok(m.includes(pkg.tip!));
  const signed = { ...pkg, signature: { wallet: "W", message: m, signature: "S" } };
  assert.deepEqual((await verifyPackage(signed, hash)).problems, []);
  const other = clone(signed); other.tip = "0".repeat(64);
  assert.ok((await verifyPackage(other, hash)).problems.length > 0);
  const { pkg: open } = await build(1, { seal: false });
  assert.throws(() => signingMessage(open), /seal/);
});

test("uygulamadaki kopya standarttaki dosyayla birebir ayni", () => {
  /* Telefon ve masa ayni kurallarla dogrulamazsa, telefonun gecerli dedigi
     paketi masa reddeder ya da tersi. Tek kaynak bu dosya; uygulama kopyalar. */
  const root = join(HERE, "..", "..", "sapling-field", "src", "core");
  if (!existsSync(root)) return;   // uygulama bu makinede yoksa atla
  for (const f of ["capture.ts", "canonical.ts", "events.ts", "community.ts", "monitoring.ts", "refund.ts", "eligibility.ts", "order.ts", "order-book.ts"]) {
    const std = readFileSync(join(HERE, "..", "src", f), "utf8").replace(/\r\n/g, "\n");
    const app = readFileSync(join(root, f), "utf8").replace(/\r\n/g, "\n");
    assert.equal(app, std, `sapling-field/src/core/${f} standarttaki kopyadan farkli`);
  }
});
