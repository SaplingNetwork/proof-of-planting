// needs: site
/* Web basvuru formu (sapling.network/apply): Discord formuyla ayni denetimler; masa web basvurusunu okur, kabul eder, reddeder; tuzak ve hiz denetimi calisir.
   K14 (16 Aralik): basvuruyu cuzdan imzalar; baskasinin cuzdaniyla kendi e-postasini yazan gecemez. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { generateKeyPairSync, sign as edSign } from "node:crypto";

import { accept, applicantKey, applicantName, applicationSignMessage, applicationStatus, decline, latestApplications, parseApplicationMessage as parseUnverified } from "../src/beta-applications.ts";
import { base58Encode, verifyEd25519Sync } from "../src/ed25519.ts";
import { parseBetaFile, type BetaFile } from "../src/beta.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const API = join(HERE, "..", "..", "Sapling Network", "sapling-v6", "functions", "api");
const web = await import(pathToFileURL(join(API, "apply.js")).href);
const discord = await import(pathToFileURL(join(API, "discord.js")).href);

/* The applicant's wallet: a real ed25519 key made for this run, so its signatures really verify. */
function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const address = base58Encode(new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(12)));
  const signWith = (text: string) => base58Encode(new Uint8Array(edSign(null, new TextEncoder().encode(text), privateKey)));
  return { address, signWith };
}
const DENIZ = wallet();
const MALLORY = wallet();
const W1 = DENIZ.address;
const W2 = "7iuiwJWKNCqWm6xx9YCLu8q9RLtMUBPumMuFDCtoLRWm";
const NOW = Date.parse("2026-10-09T18:00:00Z");
const parseApplicationMessage = (content: string) => parseUnverified(content, verifyEd25519Sync);
/* The form as the page sends it: signed by `signer` (Deniz by default) over the wallet and e-mail it carries. */
const form = (over: Record<string, unknown> = {}, signer = DENIZ, issuedAt = Date.now()) => {
  const f: Record<string, unknown> = { name: "Deniz", email: "Deniz@Gmail.com", wallet: W1, country: "de", phone: "Redmi Note 12", agree: true, website: "", elapsed: 30_000, ...over };
  const issued = new Date(issuedAt).toISOString();
  return { issued, signature: signer.signWith(web.applicationSignMessage(String(f.wallet), String(f.email).trim().toLowerCase(), issued)), ...f };
};
const empty = (): BetaFile => parseBetaFile({ schema: "sapling/beta-testers/v1", starts: "2026-10-10", ends: "2026-10-31", events: [], testers: [] });
/* What /api/apply posts to the channel: the application with its proof. */
const posted = (over: Record<string, unknown> = {}, now = NOW) => {
  const body = form(over);
  return discord.applicationMessage({ ...web.readWebApplication(body, now).application, proof: { issued: body.issued, signature: body.signature } });
};

test("the web form posts what the desk reads back, marked as web", () => {
  const r = web.readWebApplication(form(), NOW);
  assert.equal(r.application.source, "web");
  assert.equal(r.application.email, "deniz@gmail.com");
  assert.equal(r.application.country, "DE");
  assert.equal(r.application.discord, undefined);
  const msg = discord.applicationMessage(r.application);
  assert.match(msg, /Beta application\*\* — Deniz \(web\) · DE/);
  const a = parseApplicationMessage(msg)!;
  assert.equal(a.web!.name, "Deniz");
  assert.equal(applicantKey(a), `web:${W1}`);
  assert.equal(applicantName(a), "Deniz (web)");
});

test("the same checks as Discord's form, worded for a web page", () => {
  const bad = web.readWebApplication(form({ email: "nope", wallet: "0OIl", country: "Turkey", agree: false, name: "" }), NOW);
  assert.equal(bad.status, 400);
  for (const part of [/name/, /e-mail/, /Solana address/, /two letters/, /tick the box/]) assert.match(bad.error, part);
  const closed = web.readWebApplication(form({ country: "us" }), NOW);
  assert.equal(closed.status, 403);
  assert.match(closed.error, /not available/);
});

test("a bot that fills the hidden field is told yes and nothing is posted; a form sent at once is refused", () => {
  assert.deepEqual(web.readWebApplication(form({ website: "http://spam.example" }), NOW), { trap: true });
  assert.match(web.readWebApplication(form({ elapsed: 500 }), NOW).error, /very fast/);
  assert.match(web.readWebApplication(form({ elapsed: "x" }), NOW).error, /very fast/);
});

test("a name cannot break the message or ping anyone", () => {
  const msg = posted({ name: "@everyone ```\nhi" });
  assert.ok(!msg.includes("@everyone"));
  const a = parseApplicationMessage(msg)!;
  assert.equal(a.web!.name, "everyone hi");
});

test("web and Discord applicants sit side by side; applying again from the web replaces it by wallet", () => {
  const d = discord.applicationMessage(discord.readApplication({
    type: 5, member: { user: { id: "111111111111111111", username: "ada", global_name: "Ada" } },
    data: { custom_id: "beta_apply", components: Object.entries({ email: "ada@gmail.com", wallet: W2, country: "DE", phone: "Pixel", agree: "I AGREE" }).map(([k, v]) => ({ type: 1, components: [{ type: 4, custom_id: k, value: v }] })) },
  }, NOW).application);
  const r = latestApplications([posted({ phone: "old" }, NOW - 60_000), d, posted({ phone: "new" })]);
  assert.equal(r.applications.length, 2);
  assert.equal(r.applications.find((a) => a.web)!.phone, "new");
});

test("accepting a web applicant lists their wallet without a Discord id; declining keeps them out by wallet", () => {
  const a = parseApplicationMessage(posted())!;
  let f = accept(empty(), a, "2026-10-10");
  assert.deepEqual(f.testers[0], { handle: "Deniz", wallet: W1, joined: "2026-10-10" });
  assert.equal(applicationStatus(a, f), "tester");
  assert.throws(() => accept(f, a, "2026-10-10"), /already on the list/);
  parseBetaFile(JSON.parse(JSON.stringify(f)));

  f = decline(empty(), applicantKey(a), "2026-10-10", "no Android");
  assert.deepEqual(f.declined, [{ wallet: W1, at: "2026-10-10", reason: "no Android" }]);
  assert.equal(applicationStatus(a, f), "declined");
  parseBetaFile(JSON.parse(JSON.stringify(f)));
  // Accepting after all clears the decline.
  assert.deepEqual(accept(f, a, "2026-10-11").declined, []);
  assert.throws(() => decline(empty(), "web:not-a-wallet", "2026-10-10"), /not an applicant/);
});

test("a web applicant whose wallet a Discord tester already uses is not let in twice", () => {
  const f = parseBetaFile({ schema: "sapling/beta-testers/v1", starts: "2026-10-10", ends: "2026-10-31", events: [],
    testers: [{ handle: "Ada", discord: "111111111111111111", wallet: W1, joined: "2026-10-10" }] });
  const a = parseApplicationMessage(posted())!;
  assert.equal(applicationStatus(a, f), "wallet-taken");
  assert.throws(() => accept(f, a, "2026-10-10"), /one person, one wallet/);
});

test("probes are refused before the channel: non-text fields, placeholder e-mails and wallets", () => {
  for (const over of [
    { name: { a: 1 } }, { email: ["x"] }, { agree: "yes" },
    { email: "pentest38301@example.com" }, { email: "test@example.com\\n" }, { email: "a@b.test" }, { email: "a\"b@gmail.com" },
    { wallet: "11111111111111111111111111111111" }, { wallet: "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA" },
  ]) {
    const r = web.readWebApplication(form(over), NOW);
    assert.equal(r.status, 400, JSON.stringify(over));
  }
  assert.ok(web.readWebApplication(form({ email: "deniz.k+beta@proton.me" }), NOW).application, "a real address with + still passes");
  assert.equal(web.readWebApplication([form()], NOW).status, 400);
});

test("an address that keeps getting refused is shut out for a day; a person may apply three times a day", async () => {
  const store = new Map<string, string>();
  const realCaches = (globalThis as { caches?: unknown }).caches;
  (globalThis as { caches?: unknown }).caches = { default: {
    match: async (k: Request) => (store.has(k.url) ? new Response(store.get(k.url)) : undefined),
    put: async (k: Request, v: Response) => void store.set(k.url, await v.text()),
  } };
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response("{}")) as typeof fetch;
  const req = (body: unknown, ip: string) => new Request("https://sapling.network/api/apply", { method: "POST", body: JSON.stringify(body), headers: { "CF-Connecting-IP": ip, "Origin": "https://sapling.network", "Content-Type": "application/json" } });
  const env = { BETA_OPEN: "1", DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" };
  try {
    for (let i = 0; i < web.LIMITS.strikes; i++) assert.equal((await web.onRequestPost({ request: req(form({ email: "x@example.com" }), "1.1.1.1"), env })).status, 400);
    const shut = await web.onRequestPost({ request: req(form(), "1.1.1.1"), env });
    assert.equal(shut.status, 429);
    assert.match((await shut.json()).error, /tomorrow/);
    // Another address is untouched.
    assert.equal((await web.onRequestPost({ request: req(form(), "2.2.2.2"), env })).status, 200);
    // Day cap: the minute limit is cleared by hand here, as if a minute had passed.
    for (let i = 0; i < 2; i++) {
      for (const k of [...store.keys()]) if (k.includes("__apply-minute")) store.delete(k);
      assert.equal((await web.onRequestPost({ request: req(form(), "2.2.2.2"), env })).status, 200);
    }
    for (const k of [...store.keys()]) if (k.includes("__apply-minute")) store.delete(k);
    assert.equal((await web.onRequestPost({ request: req(form(), "2.2.2.2"), env })).status, 429);
  } finally {
    globalThis.fetch = realFetch;
    (globalThis as { caches?: unknown }).caches = realCaches;
  }
});

test("another website's page, or a non-JSON post, is refused before anything is read", async () => {
  const env = { BETA_OPEN: "1", DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" };
  const send = (headers: Record<string, string>) => web.onRequestPost({ request: new Request("https://sapling.network/api/apply", { method: "POST", body: JSON.stringify(form()), headers }), env });
  assert.equal((await send({ "Content-Type": "application/json" })).status, 403, "no Origin: a script");
  assert.equal((await send({ Origin: "https://evil.example", "Content-Type": "application/json" })).status, 403);
  assert.equal((await send({ Origin: "https://sapling.network", "Content-Type": "text/plain" })).status, 403);
});

test("the endpoint: a trap answers ok without posting; no webhook means nothing is saved", async () => {
  const req = (body: unknown) => new Request("https://sapling.network/api/apply", { method: "POST", body: JSON.stringify(body), headers: { "Origin": "https://sapling.network", "Content-Type": "application/json" } });
  let calls = 0;
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => { calls++; return new Response("{}"); }) as typeof fetch;
  try {
    const trap = await web.onRequestPost({ request: req(form({ website: "x" })), env: { BETA_OPEN: "1", DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" } });
    assert.deepEqual(await trap.json(), { ok: true });
    const none = await web.onRequestPost({ request: req(form()), env: { BETA_OPEN: "1" } });
    assert.equal(none.status, 503);
    const good = await web.onRequestPost({ request: req(form()), env: { BETA_OPEN: "1", DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" } });
    assert.deepEqual(await good.json(), { ok: true });
    assert.equal(calls, 1);
    const junk = await web.onRequestPost({ request: new Request("https://sapling.network/api/apply", { method: "POST", body: "{", headers: { "Origin": "https://sapling.network", "Content-Type": "application/json" } }), env: { BETA_OPEN: "1" } });
    assert.equal(junk.status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the page and the desk sign and check the very same text", () => {
  const issued = "2026-12-16T18:00:00.000Z";
  assert.equal(web.applicationSignMessage(W1, "deniz@gmail.com", issued), applicationSignMessage(W1, "deniz@gmail.com", issued));
  assert.match(applicationSignMessage(W1, "deniz@gmail.com", issued), /does not move funds/);
});

test("K14: the wallet's own signature passes; someone else's wallet with their own e-mail does not", async () => {
  const verify = async (key: Uint8Array, message: Uint8Array, sig: Uint8Array) => verifyEd25519Sync(base58Encode(key), message, base58Encode(sig));
  const check = (body: Record<string, unknown>, now = Date.now()) => {
    const r = web.readWebApplication(body, now);
    return web.checkWalletProof(body, r.application, now, verify);
  };
  const ok = await check(form());
  assert.ok(ok.proof && !ok.error, JSON.stringify(ok));

  // The attack: Deniz's wallet, Mallory's e-mail, signed by Mallory.
  const attack = await check(form({ email: "mallory@gmail.com" }, MALLORY));
  assert.equal(attack.status, 403);
  assert.match(attack.error, /not from this wallet/);
  // A signature Deniz made for another e-mail cannot be moved onto Mallory's.
  const moved = { ...form(), email: "mallory@gmail.com" };
  assert.equal((await check(moved)).status, 403);
  // No signature, an old one, one from the future.
  assert.match((await check({ ...form(), signature: "" })).error, /sign the application/);
  assert.match((await check(form({}, DENIZ, Date.now() - 11 * 60_000))).error, /too old/);
  assert.match((await check(form({}, DENIZ, Date.now() + 5 * 60_000))).error, /too old/);
});

test("K14 at the desk: only an application its wallet signed can be accepted", () => {
  const f = empty();
  const good = parseApplicationMessage(posted())!;
  assert.equal(good.proven, true);
  assert.equal(applicationStatus(good, f), "new");

  // Sent before 16 December, or posted round the form: no proof.
  const old = parseApplicationMessage(discord.applicationMessage(web.readWebApplication(form(), NOW).application))!;
  assert.equal(old.proven, false);
  assert.equal(applicationStatus(old, f), "unproven");
  assert.throws(() => accept(f, old, "2026-12-16"), /did not sign this application/);

  // The e-mail changed in the channel after signing: the proof no longer fits.
  const tampered = posted().replace("deniz@gmail.com", "mallory@gmail.com");
  const t = parseApplicationMessage(tampered)!;
  assert.equal(t.email, "mallory@gmail.com");
  assert.equal(t.proven, false);
  assert.equal(applicationStatus(t, f), "unproven");

  // Read without a verifier, nothing from the web counts as proven.
  assert.equal(parseUnverified(posted())!.proven, false);
});

test("the endpoint refuses an unsigned or misdirected application before posting, and posts the proof with a good one", async () => {
  const req = (body: unknown) => new Request("https://sapling.network/api/apply", { method: "POST", body: JSON.stringify(body), headers: { "Origin": "https://sapling.network", "Content-Type": "application/json" } });
  const sent: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (_u: string, init: RequestInit) => { sent.push(String(init.body)); return new Response("{}"); }) as typeof fetch;
  const env = { BETA_OPEN: "1", DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" };
  try {
    assert.equal((await web.onRequestPost({ request: req({ ...form(), signature: undefined }), env })).status, 400);
    assert.equal((await web.onRequestPost({ request: req(form({ email: "mallory@gmail.com" }, MALLORY)), env })).status, 403);
    assert.equal(sent.length, 0, "nothing reaches the channel");
    assert.equal((await web.onRequestPost({ request: req(form()), env })).status, 200);
    const a = parseApplicationMessage(JSON.parse(sent[0]).content)!;
    assert.equal(a.proven, true);
    assert.equal(a.wallet, W1);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("the apply page signs the same text the endpoint and the desk check", async () => {
  const { readFileSync } = await import("node:fs");
  const { spawnSync } = await import("node:child_process");
  const vm = await import("node:vm");
  // The form is read from its source in build_legal.py, so it stays checked while the
  // beta is closed and the served page is only a notice.
  const SITE = join(API, "..", "..", "..");
  const py = spawnSync(process.env.PYTHON ?? "python", ["-c", "import sys; sys.path.insert(0, sys.argv[1]); import build_legal; sys.stdout.write(build_legal.APPLY_HTML)", SITE], { encoding: "utf8", env: { ...process.env, PYTHONIOENCODING: "utf-8" } });
  assert.equal(py.status, 0, py.stderr);
  const page = py.stdout;
  const served = readFileSync(join(API, "..", "..", "apply", "index.html"), "utf8");
  if (/data-beta="closed"/.test(served)) assert.doesNotMatch(served, /api\/apply|<form/, "a closed page has no form");
  else assert.ok(served.includes(page.trim().slice(0, 200)), "the served page is the form from build_legal.py");
  const fn = /function signMessage\(wallet, email, issued\)\{[\s\S]*?\n        \}/.exec(page);
  assert.ok(fn, "signMessage not found in sapling-v6/apply/index.html");
  const pageSign = vm.runInNewContext(`(${fn[0]})`) as (w: string, e: string, i: string) => string;
  const issued = "2026-12-16T18:00:00.000Z";
  assert.equal(pageSign(W1, "deniz@gmail.com", issued), applicationSignMessage(W1, "deniz@gmail.com", issued));
  // The page sends the e-mail as the endpoint judges it, and the signature with it.
  assert.match(page, /email = val\("fEmail"\)\.toLowerCase\(\)/);
  assert.match(page, /issued: issued, signature: base58\(/);
});

test("the beta is closed: the web form posts nothing unless BETA_OPEN is \"1\"", async () => {
  const req = (body: unknown) => new Request("https://sapling.network/api/apply", { method: "POST", body: JSON.stringify(body), headers: { "Origin": "https://sapling.network", "Content-Type": "application/json" } });
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response("{}"); }) as typeof fetch;
  try {
    for (const env of [{}, { BETA_OPEN: "0" }, { BETA_OPEN: "true" }, { DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" }]) {
      const res = await web.onRequestPost({ request: req(form()), env });
      assert.equal(res.status, 410, JSON.stringify(env));
      assert.match((await res.json()).error, /applications are closed/);
    }
    assert.equal(calls, 0, "nothing reached the channel");
  } finally {
    globalThis.fetch = realFetch;
  }
});
