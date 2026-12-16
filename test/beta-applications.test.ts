// needs: site
/* Beta basvurulari: formun yazdigi mesaj geri okunuyor; kabul listeye kanaldaki cuzdanla ekliyor; tekrar basvuru eskisinin yerini aliyor. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { accept, applicationStatus, decline, latestApplications, parseApplicationMessage } from "../src/beta-applications.ts";
import { parseBetaFile, type BetaFile } from "../src/beta.ts";

const HERE = dirname(fileURLToPath(import.meta.url));
const form = await import(pathToFileURL(join(HERE, "..", "..", "Sapling Network", "sapling-v6", "functions", "api", "discord.js")).href);

const W1 = "9E2WNkMpvp7XoA6wQA65zoY7KhYdieAp7qub1N35K44z";
const W2 = "7iuiwJWKNCqWm6xx9YCLu8q9RLtMUBPumMuFDCtoLRWm";
const modal = (id: string, name: string, f: Record<string, string>) => ({
  type: 5,
  member: { user: { id, username: name.toLowerCase(), global_name: name } },
  data: { custom_id: "beta_apply", components: Object.entries(f).map(([k, v]) => ({ type: 1, components: [{ type: 4, custom_id: k, value: v }] })) },
});
const msg = (id: string, name: string, wallet: string, at: string, country = "TR") =>
  form.applicationMessage(form.readApplication(modal(id, name, { email: `${name}@gmail.com`, wallet, country, phone: "Pixel 8", agree: "I AGREE" }), Date.parse(at)).application);

const empty = (): BetaFile => parseBetaFile({ schema: "sapling/beta-testers/v1", starts: "2026-10-10", ends: "2026-10-31", events: [], testers: [] });

test("what the form posts, the desk reads back", () => {
  const a = parseApplicationMessage(msg("111111111111111111", "Ada", W1, "2026-10-05T10:00:00Z"))!;
  assert.equal(a.discord.id, "111111111111111111");
  assert.equal(a.discord.name, "Ada (@ada)");
  assert.equal(a.wallet, W1);
  assert.equal(a.email, "ada@gmail.com");
  assert.equal(parseApplicationMessage("hello"), null);
  assert.equal(parseApplicationMessage("```json\n{\"schema\":\"other\"}\n```"), null);
});

test("applying again replaces the earlier application; unreadable messages are counted", () => {
  const r = latestApplications([
    msg("111111111111111111", "Ada", W2, "2026-10-05T12:00:00Z"),
    "**not an application**",
    msg("111111111111111111", "Ada", W1, "2026-10-05T10:00:00Z"),
    msg("222222222222222222", "Bo", W2, "2026-10-04T10:00:00Z"),
  ]);
  assert.equal(r.unreadable, 1);
  assert.equal(r.applications.length, 2);
  assert.equal(r.applications[0].wallet, W2, "Ada's later application, with the new wallet");
});

test("accepting adds the wallet and Discord id from the application", () => {
  const a = parseApplicationMessage(msg("111111111111111111", "Ada", W1, "2026-10-05T10:00:00Z"))!;
  const f = accept(empty(), a, "2026-10-06");
  assert.deepEqual(f.testers, [{ handle: "Ada (@ada)", discord: "111111111111111111", wallet: W1, joined: "2026-10-06" }]);
  assert.doesNotThrow(() => parseBetaFile(f));
  assert.equal(applicationStatus(a, f), "tester");
  assert.throws(() => accept(f, a, "2026-10-06"), /already on the list/);
});

test("one wallet, one person; closed countries are not accepted", () => {
  const ada = parseApplicationMessage(msg("111111111111111111", "Ada", W1, "2026-10-05T10:00:00Z"))!;
  const bo = parseApplicationMessage(msg("222222222222222222", "Bo", W1, "2026-10-05T11:00:00Z"))!;
  const f = accept(empty(), ada, "2026-10-06");
  assert.equal(applicationStatus(bo, f), "wallet-taken");
  assert.throws(() => accept(f, bo, "2026-10-06"), /one person, one wallet/);
  const us = { ...bo, wallet: W2, country: "US" };
  assert.equal(applicationStatus(us, f), "closed-country");
  assert.throws(() => accept(f, us, "2026-10-06"), /closed in US/);
});

test("two testers with the same display name get distinct handles", () => {
  const a = parseApplicationMessage(msg("111111111111111111", "Ada", W1, "2026-10-05T10:00:00Z"))!;
  const b = { ...a, discord: { id: "333333333333333333", name: a.discord.name }, wallet: W2 };
  const f = accept(accept(empty(), a, "2026-10-06"), b, "2026-10-06");
  assert.equal(f.testers[1].handle, "Ada (@ada) #3333");
  assert.doesNotThrow(() => parseBetaFile(f));
});

test("declining is remembered, and accepting later clears it", () => {
  const a = parseApplicationMessage(msg("111111111111111111", "Ada", W1, "2026-10-05T10:00:00Z"))!;
  const d = decline(empty(), a.discord.id, "2026-10-06", "no Android phone");
  assert.equal(applicationStatus(a, d), "declined");
  assert.doesNotThrow(() => parseBetaFile(d));
  const f = accept(d, a, "2026-10-07");
  assert.deepEqual(f.declined, []);
  assert.throws(() => decline(f, a.discord.id, "2026-10-07"), /already a tester/);
});
