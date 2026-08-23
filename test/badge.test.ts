import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TIERS, badgeMetadata, badgeUri, qualifyingTrees, tiersEarned, tiersOwed,
} from "../src/badge.ts";

const SITE = "https://sapling.network";
const tier = (id: string) => TIERS.find((t) => t.id === id)!;

test("a badge needs funding and proof at the same time", () => {
  /* Buying a thousand certificates funds nothing, so it earns nothing. */
  assert.equal(qualifyingTrees(0, 1000), 0);
  /* Funding a thousand and selling the certificates leaves no proof. */
  assert.equal(qualifyingTrees(1000, 0), 0);
  assert.equal(qualifyingTrees(1000, 1000), 1000);
});

test("the smaller of the two decides, in both directions", () => {
  assert.equal(qualifyingTrees(1000, 40), 40);
  assert.equal(qualifyingTrees(40, 1000), 40);
});

test("odd chain data yields no badge rather than an exception", () => {
  assert.equal(qualifyingTrees(NaN, 10), 0);
  assert.equal(qualifyingTrees(10, Infinity), 0);
  assert.equal(qualifyingTrees(-5, 10), 0);
  assert.equal(qualifyingTrees(10.9, 10.2), 10);
});

test("a milestone is reached exactly at its threshold, not one tree later", () => {
  assert.deepEqual(tiersEarned(9).map((t) => t.id), []);
  assert.deepEqual(tiersEarned(10).map((t) => t.id), ["copse"]);
});

test("milestones accumulate — reaching Forest keeps the earlier two", () => {
  assert.deepEqual(tiersEarned(1000).map((t) => t.id), ["copse", "woodland", "forest"]);
});

test("running twice mints nothing the second time", () => {
  const first = tiersOwed(1000, []);
  assert.equal(first.length, 3);
  const second = tiersOwed(1000, first.map((t) => t.id));
  assert.deepEqual(second, []);
});

test("a wallet that already holds the top badge is still owed the ones it skipped", () => {
  /* Someone whose first purchase clears every threshold at once, and whose
     run was interrupted after the last mint, must still get the earlier
     badges rather than being silently left short. */
  assert.deepEqual(tiersOwed(1000, ["forest"]).map((t) => t.id), ["copse", "woodland"]);
});

test("thresholds increase, so a higher tier is never easier than a lower one", () => {
  for (let i = 1; i < TIERS.length; i++) {
    assert.ok(TIERS[i].trees > TIERS[i - 1].trees);
  }
});

test("tier ids are unique — the owed calculation keys on them", () => {
  assert.equal(new Set(TIERS.map((t) => t.id)).size, TIERS.length);
});

test("no tier reuses First Grove, which Section 8.1 already defines", () => {
  for (const t of TIERS) assert.doesNotMatch(t.name, /grove/i);
});

test("the badge says plainly that it is not a credit and cannot move", () => {
  const m = badgeMetadata(tier("forest"), SITE);
  assert.match(m.description, /not a carbon credit/);
  assert.match(m.description, /cannot be transferred/);
  assert.equal(m.attributes.find((a) => a.trait_type === "Transferable")?.value, "No");
});

test("the badge states the threshold, not a holder's exact count", () => {
  /* One file serves every holder at a tier, so an exact number would be
     wrong for all but one of them. */
  const m = badgeMetadata(tier("woodland"), SITE);
  assert.equal(m.attributes.find((a) => a.trait_type === "Trees funded")?.value, "100 or more");
});

test("the badge claims no age or habitat the trees have not had time for", () => {
  const m = badgeMetadata(tier("forest"), SITE);
  assert.doesNotMatch(m.description, /old.?growth|mature|ancient|habitat|ecosystem/i);
});

test("badge files sit apart from certificates and records", () => {
  const u = badgeUri("forest", SITE);
  assert.match(u, /\/badges\/forest\.json$/);
  assert.doesNotMatch(u, /\/certificates\/|\/records\//);
});

test("every tier produces metadata naming that tier", () => {
  for (const t of TIERS) {
    const m = badgeMetadata(t, SITE);
    assert.equal(m.name, `Sapling ${t.name}`);
    assert.equal(m.attributes.find((a) => a.trait_type === "Milestone")?.value, t.name);
  }
});
