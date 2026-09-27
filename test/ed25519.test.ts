/* Paket imzasi: gercek ed25519 dogrulamasi. Imza dizesinin varligi yetmez;
   yanlis imza, baska cuzdan, degistirilmis metin problem; dogrulayici
   verilmezse "kontrol edilmedi" uyarisi — sessiz gecis yok. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import bs58 from "bs58";

import { CAPTURE_SCHEMA, openPackage, sealPackage, signingMessage, verifyPackage, type CaptureHeader, type CapturePackage, type Hasher } from "../src/capture.ts";
import { base58Decode, base58Encode, verifyEd25519 } from "../src/ed25519.ts";

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");

function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(12));
  return { address: base58Encode(raw), sign: (m: Uint8Array) => base58Encode(new Uint8Array(sign(null, m, privateKey))) };
}

test("base58: bs58 ile ayni sonuc, bastaki sifirlar korunuyor, gecersiz harf reddediliyor", () => {
  for (const b of [new Uint8Array([]), new Uint8Array([0, 0, 1, 2]), new Uint8Array(32).fill(255), createHash("sha256").update("x").digest()]) {
    const u = new Uint8Array(b);
    assert.equal(base58Encode(u), bs58.encode(u));
    assert.deepEqual(base58Decode(bs58.encode(u)), u);
  }
  assert.throws(() => base58Decode("0OIl"), /not base58/);
});

test("ed25519: dogru imza gecer; baska metin, baska cuzdan, bozuk imza gecmez", async () => {
  const a = wallet(), b = wallet();
  const m = new TextEncoder().encode("hello");
  const s = a.sign(m);
  assert.equal(await verifyEd25519(a.address, m, s), true);
  assert.equal(await verifyEd25519(a.address, new TextEncoder().encode("hellO"), s), false);
  assert.equal(await verifyEd25519(b.address, m, s), false);
  assert.equal(await verifyEd25519(a.address, m, b.sign(m)), false);
  assert.equal(await verifyEd25519(a.address, m, "1111"), false);
});

async function sealed(capturer?: string): Promise<CapturePackage> {
  const header: CaptureHeader = {
    schema: CAPTURE_SCHEMA, sessionId: "sig-test-0001", createdAt: "2026-11-11T08:00:00.000Z", mode: "plot",
    species: "Pinus brutia", site: "t", device: { os: "android", osVersion: "15", app: "1" },
    ...(capturer ? { capturer: { wallet: capturer } } : {}),
  };
  return sealPackage(await openPackage(header, hash), { closedAt: "2026-11-11T09:00:00.000Z", track: [] }, hash);
}

const signed = (pkg: CapturePackage, w: ReturnType<typeof wallet>, signWith = w): CapturePackage => {
  const message = signingMessage(pkg);
  return { ...pkg, signature: { wallet: w.address, message, signature: signWith.sign(new TextEncoder().encode(message)) } };
};

test("verifyPackage: gercek imza temiz; sahte imza problem; dogrulayicisiz uyari", async () => {
  const w = wallet(), other = wallet();
  const pkg = await sealed();
  const good = signed(pkg, w);
  const r1 = await verifyPackage(good, hash, undefined, verifyEd25519);
  assert.ok(!r1.problems.some((p) => /signature/.test(p)), JSON.stringify(r1.problems));
  assert.ok(!r1.warnings.some((x) => /not checked/.test(x)));

  const forged = signed(pkg, w, other); // w'nin adresi, other'in imzasi
  const r2 = await verifyPackage(forged, hash, undefined, verifyEd25519);
  assert.ok(r2.problems.some((p) => p === `signature does not verify for wallet ${w.address}`), JSON.stringify(r2.problems));

  const typed = { ...good, signature: { ...good.signature!, signature: "3xYz" } };
  assert.ok((await verifyPackage(typed, hash, undefined, verifyEd25519)).problems.some((p) => /does not verify/.test(p)));

  const r3 = await verifyPackage(good, hash);
  assert.ok(r3.warnings.includes("signed, but the signature was not checked here"), JSON.stringify(r3.warnings));
});

test("verifyPackage: dogrulayici hata firlatirsa gecti sayilmiyor, 'gecersiz' de denmiyor", async () => {
  const w = wallet();
  const good = signed(await sealed(), w);
  const boom = async () => { throw new Error("boom"); };
  const r = await verifyPackage(good, hash, undefined, boom);
  assert.ok(r.problems.includes("signature could not be checked: boom"), JSON.stringify(r.problems));
  assert.ok(!r.problems.some((p) => /does not verify/.test(p)));
});

test("verifyPackage: oturumu acan cuzdanla imzalayan farkliysa problem", async () => {
  const opener = wallet(), signer = wallet();
  const pkg = signed(await sealed(opener.address), signer);
  const r = await verifyPackage(pkg, hash, undefined, verifyEd25519);
  assert.ok(r.problems.includes(`signed by ${signer.address}, but the session was opened by ${opener.address}`), JSON.stringify(r.problems));
  const same = signed(await sealed(opener.address), opener);
  assert.deepEqual((await verifyPackage(same, hash, undefined, verifyEd25519)).problems, []);
});
