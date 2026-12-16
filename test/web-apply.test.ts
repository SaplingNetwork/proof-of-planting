// needs: site
/* Web basvuru formu (sapling.network/apply): Discord formuyla ayni denetimler; masa web basvurusunu okur, kabul eder, reddeder; tuzak ve hiz denetimi calisir. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { accept, applicantKey, applicantName, applicationStatus, decline, latestApplications, parseApplicationMessage } from "../src/beta-applications.ts";
import { parseBetaFile, type BetaFile } from "../src/beta.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const API = join(HERE, "..", "..", "Sapling Network", "sapling-v6", "functions", "api");
const web = await import(pathToFileURL(join(API, "apply.js")).href);
const discord = await import(pathToFileURL(join(API, "discord.js")).href);

const W1 = "9E2WNkMpvp7XoA6wQA65zoY7KhYdieAp7qub1N35K44z";
const W2 = "7iuiwJWKNCqWm6xx9YCLu8q9RLtMUBPumMuFDCtoLRWm";
const NOW = Date.parse("2026-10-09T18:00:00Z");
const form = (over: Record<string, unknown> = {}) => ({
  name: "Deniz", email: "Deniz@Gmail.com", wallet: W1, country: "tr", phone: "Redmi Note 12", agree: true, website: "", elapsed: 30_000, ...over,
});
const empty = (): BetaFile => parseBetaFile({ schema: "sapling/beta-testers/v1", starts: "2026-10-10", ends: "2026-10-31", events: [], testers: [] });
const posted = (over: Record<string, unknown> = {}, now = NOW) =>
  discord.applicationMessage(web.readWebApplication(form(over), now).application);

test("the web form posts what the desk reads back, marked as web", () => {
  const r = web.readWebApplication(form(), NOW);
  assert.equal(r.application.source, "web");
  assert.equal(r.application.email, "deniz@gmail.com");
  assert.equal(r.application.country, "TR");
  assert.equal(r.application.discord, undefined);
  const msg = discord.applicationMessage(r.application);
  assert.match(msg, /Beta application\*\* — Deniz \(web\) · TR/);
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
  const env = { DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" };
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
  const env = { DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" };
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
    const trap = await web.onRequestPost({ request: req(form({ website: "x" })), env: { DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" } });
    assert.deepEqual(await trap.json(), { ok: true });
    const none = await web.onRequestPost({ request: req(form()), env: {} });
    assert.equal(none.status, 503);
    const good = await web.onRequestPost({ request: req(form()), env: { DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" } });
    assert.deepEqual(await good.json(), { ok: true });
    assert.equal(calls, 1);
    const junk = await web.onRequestPost({ request: new Request("https://sapling.network/api/apply", { method: "POST", body: "{", headers: { "Origin": "https://sapling.network", "Content-Type": "application/json" } }), env: {} });
    assert.equal(junk.status, 400);
  } finally {
    globalThis.fetch = realFetch;
  }
});
