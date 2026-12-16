// needs: site, app
/* Uygulamadan kimlik kontrolu: site fonksiyonu yalniz cuzdan sahibinin taze imzasiyla oturum acar; uygulama ile ayni mesaji kurar. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { base58Encode } from "../src/ed25519.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const fn = await import(pathToFileURL(join(HERE, "..", "..", "Sapling Network", "sapling-v6", "functions", "api", "kyc-session.js")).href);
const app = await import(pathToFileURL(join(HERE, "..", "..", "sapling-field", "src", "rewards", "id-check.ts")).href);

const subtle = webcrypto.subtle;
const pair = (await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
const pub = new Uint8Array(await subtle.exportKey("raw", pair.publicKey));
const WALLET = base58Encode(pub);
const verify = async (key: Uint8Array, msg: Uint8Array, sig: Uint8Array) =>
  subtle.verify("Ed25519", await subtle.importKey("raw", key, { name: "Ed25519" }, false, ["verify"]), sig, msg);
const sign = async (text: string) => base58Encode(new Uint8Array(await subtle.sign("Ed25519", pair.privateKey, new TextEncoder().encode(text))));

const NOW = Date.parse("2026-10-03T18:00:00Z");
const issued = new Date(NOW - 60_000).toISOString();

test("the app and the site build the same message", () => {
  assert.equal(app.idCheckMessage(WALLET, issued), fn.idCheckMessage(WALLET, issued));
});

test("base58 decoding is the inverse of the standard's encoder", () => {
  assert.deepEqual(fn.base58Decode(WALLET), pub);
  assert.deepEqual(fn.base58Decode(base58Encode(new Uint8Array([0, 0, 1, 2]))), new Uint8Array([0, 0, 1, 2]));
});

test("a fresh signature by the wallet opens a check", async () => {
  const signature = await sign(fn.idCheckMessage(WALLET, issued));
  assert.deepEqual(await fn.checkRequest({ wallet: WALLET, issued, signature, language: "tr" }, NOW, verify), { wallet: WALLET, language: "tr" });
  const other = await fn.checkRequest({ wallet: WALLET, issued, signature, language: "xx" }, NOW, verify);
  assert.equal(other.language, "en");
});

test("another wallet, an altered message, an old or future signature are refused", async () => {
  const signature = await sign(fn.idCheckMessage(WALLET, issued));
  const someoneElse = "DZnpyrsmVJhYrjDB4mHSgM9ydJyDYT8ZRnmFftryjENs";
  assert.equal((await fn.checkRequest({ wallet: someoneElse, issued, signature }, NOW, verify)).status, 403);
  assert.equal((await fn.checkRequest({ wallet: WALLET, issued: new Date(NOW - 30_000).toISOString(), signature }, NOW, verify)).status, 403);
  const old = new Date(NOW - fn.MAX_AGE_MS - 1000).toISOString();
  assert.equal((await fn.checkRequest({ wallet: WALLET, issued: old, signature: await sign(fn.idCheckMessage(WALLET, old)) }, NOW, verify)).status, 400);
  const future = new Date(NOW + 5 * 60_000).toISOString();
  assert.equal((await fn.checkRequest({ wallet: WALLET, issued: future, signature: await sign(fn.idCheckMessage(WALLET, future)) }, NOW, verify)).status, 400);
  assert.equal((await fn.checkRequest({ wallet: "0OIl", issued, signature }, NOW, verify)).status, 400);
  assert.equal((await fn.checkRequest(null, NOW, verify)).status, 400);
});

test("without the Didit settings the function says checks are not open", async () => {
  const r = await fn.onRequestPost({ request: new Request("https://x/api/kyc-session", { method: "POST", body: "{}" }), env: {} });
  assert.equal(r.status, 503);
});

test("the wallet's own sessions are read; another wallet's and a failed lookup are not", async () => {
  const rows = [
    { vendor_data: WALLET, status: "Not Started", session_url: "https://verify.didit.me/a", full_name: "x" },
    { vendor_data: "someone-else", status: "Approved", session_url: "https://verify.didit.me/b" },
  ];
  const get = async () => new Response(JSON.stringify({ results: rows }));
  const mine = await fn.sessionsOf("k", WALLET, get);
  assert.deepEqual(mine, [{ status: "Not Started", session_url: "https://verify.didit.me/a" }]);
  // Only status and link leave the lookup: no name, no picture.
  assert.equal(Object.keys(mine[0]).length, 2);
  assert.deepEqual(await fn.sessionsOf("k", WALLET, async () => new Response("no", { status: 403 })), []);
  assert.deepEqual(await fn.sessionsOf("k", WALLET, async () => { throw new Error("offline"); }), []);
});
