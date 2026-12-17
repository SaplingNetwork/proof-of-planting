// needs: site
/* Beta basvuru formu: yalniz Discord'un imzaladigi istek kabul edilir; form bicimleri denetlenir; kapali ulkeler kuralla ayni. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { CLOSED_TO_ALL } from "../src/eligibility.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const fn = await import(pathToFileURL(join(HERE, "..", "..", "Sapling Network", "sapling-v6", "functions", "api", "discord.js")).href);

const subtle = webcrypto.subtle;
const pair = (await subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"])) as CryptoKeyPair;
const hex = (b: ArrayBuffer | Uint8Array) => Buffer.from(b instanceof Uint8Array ? b : new Uint8Array(b)).toString("hex");
const PUBLIC = hex(await subtle.exportKey("raw", pair.publicKey));
const WALLET = "9E2WNkMpvp7XoA6wQA65zoY7KhYdieAp7qub1N35K44z";

async function signed(body: unknown, opts: { forge?: boolean } = {}) {
  const text = JSON.stringify(body);
  const ts = "1791060000";
  const sig = hex(await subtle.sign("Ed25519", pair.privateKey, new TextEncoder().encode(ts + (opts.forge ? text + " " : text))));
  return new Request("https://sapling.network/api/discord", { method: "POST", body: text, headers: { "X-Signature-Ed25519": sig, "X-Signature-Timestamp": ts } });
}

const modal = (fields: Record<string, string>) => ({
  type: 5,
  member: { user: { id: "123", username: "tester", global_name: "Tester" } },
  data: { custom_id: "beta_apply", components: Object.entries(fields).map(([k, v]) => ({ type: 1, components: [{ type: 4, custom_id: k, value: v }] })) },
});
const good = { email: "Tester@Gmail.com", wallet: WALLET, country: "de", phone: "Galaxy S23", agree: "i agree" };

test("the closed countries are the rules' closed countries", () => {
  assert.deepEqual([...fn.CLOSED].sort(), [...CLOSED_TO_ALL].sort());
});

test("only requests Discord signed are answered", async () => {
  const env = { DISCORD_PUBLIC_KEY: PUBLIC };
  assert.equal((await fn.onRequestPost({ request: await signed({ type: 1 }), env })).status, 200);
  assert.deepEqual(await (await fn.onRequestPost({ request: await signed({ type: 1 }), env })).json(), { type: 1 });
  assert.equal((await fn.onRequestPost({ request: await signed({ type: 1 }, { forge: true }), env })).status, 401);
  assert.equal((await fn.onRequestPost({ request: new Request("https://x/api/discord", { method: "POST", body: "{}" }), env })).status, 401);
  assert.equal((await fn.onRequestPost({ request: await signed({ type: 1 }), env: {} })).status, 503);
});

test("/apply opens the form, and Discord's limits on it are kept", async () => {
  const r = await fn.onRequestPost({ request: await signed({ type: 2, data: { name: "apply" } }), env: { DISCORD_PUBLIC_KEY: PUBLIC, BETA_OPEN: "1" } });
  const form = await r.json();
  assert.equal(form.type, 9);
  assert.ok(form.data.title.length <= 45);
  assert.ok(form.data.components.length <= 5);
  for (const row of form.data.components) assert.ok(row.components[0].label.length <= 45, row.components[0].label);

  const button = await fn.onRequestPost({ request: await signed({ type: 3, data: { custom_id: fn.APPLY_BUTTON } }), env: { DISCORD_PUBLIC_KEY: PUBLIC, BETA_OPEN: "1" } });
  assert.deepEqual(await button.json(), form, "the Apply button opens the same form");
});

test("a good application is normalised and posted; the applicant hears back privately", async () => {
  const r = fn.readApplication(modal(good), Date.parse("2026-10-04T10:00:00Z"));
  assert.deepEqual(r.application, {
    schema: "sapling/beta-application/v1", at: "2026-10-04T10:00:00.000Z",
    discord: { id: "123", name: "Tester (@tester)" }, email: "tester@gmail.com", wallet: WALLET, country: "DE", phone: "Galaxy S23",
  });
  const msg = fn.applicationMessage(r.application);
  const block = /```json\n(.+)\n```/.exec(msg)![1];
  assert.deepEqual(JSON.parse(block), r.application, "the desk can read back exactly what was sent");

  const posted: string[] = [];
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async (url: string, init: RequestInit) => {
    posted.push(String(url) + " " + String(init.body));
    return new Response("{}", { status: 200 });
  }) as typeof fetch;
  try {
    const res = await fn.onRequestPost({ request: await signed(modal(good)), env: { DISCORD_PUBLIC_KEY: PUBLIC, BETA_OPEN: "1", DISCORD_APPLICATIONS_WEBHOOK: "https://discord.com/api/webhooks/1/x" } });
    const body = await res.json();
    assert.equal(body.data.flags, 64, "ephemeral: only the applicant sees the answer");
    assert.match(body.data.content, /application is in/);
    assert.equal(posted.length, 1);
    assert.match(posted[0], /^https:\/\/discord\.com\/api\/webhooks\/1\/x\?wait=true /);
  } finally {
    globalThis.fetch = realFetch;
  }
});

test("bad fields are named, and closed countries are refused without posting", () => {
  const bad = fn.readApplication(modal({ ...good, email: "nope", wallet: "0OIl", country: "Turkey", agree: "yes" }), 0);
  assert.match(bad.error, /e-mail/);
  assert.match(bad.error, /Solana address/);
  assert.match(bad.error, /two letters/);
  assert.match(bad.error, /I AGREE/);
  assert.match(fn.readApplication(modal({ ...good, country: "us" }), 0).error, /not available/);
  assert.match(fn.readApplication({ type: 5, data: { components: [] } }, 0).error, /inside the Sapling Network server/);
});

test("a name cannot ping anyone or break out of the JSON block", () => {
  const r = fn.readApplication({ ...modal({ ...good, phone: "```@everyone" }), member: { user: { id: "1", username: "x", global_name: "@everyone ```" } } }, 0);
  const msg = fn.applicationMessage(r.application);
  assert.equal((msg.match(/```/g) ?? []).length, 2, "exactly the opening and closing fence");
  assert.deepEqual(JSON.parse(/```json\n(.+)\n```/.exec(msg)![1]), r.application, "and the desk still reads the name as typed");
  assert.doesNotMatch(msg.split("\n")[0], /@everyone/);
});

test("the beta is closed: /apply, the Apply button and a late form submit all answer that it is closed", async () => {
  const realFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => { calls++; return new Response("{}"); }) as typeof fetch;
  try {
    const env = { DISCORD_PUBLIC_KEY: PUBLIC, DISCORD_APPLICATIONS_WEBHOOK: "https://discord.example/hook" };
    for (const body of [{ type: 2, data: { name: "apply" } }, { type: 3, data: { custom_id: fn.APPLY_BUTTON } }, modal(good)]) {
      const out = await (await fn.onRequestPost({ request: await signed(body), env })).json();
      assert.equal(out.type, 4, "a message, not the form");
      assert.match(out.data.content, /applications are closed/);
    }
    assert.equal(calls, 0, "nothing reached the channel");
    assert.deepEqual(await (await fn.onRequestPost({ request: await signed({ type: 1 }), env })).json(), { type: 1 }, "PING still answers");
  } finally {
    globalThis.fetch = realFetch;
  }
});
