import { test } from "node:test";
import assert from "node:assert/strict";
import { latestCheck, parseMonitoring, siteOf, siteSurvival, survival, timelines, type Check, type MonitoringFile } from "../src/monitoring.ts";

const W1 = "Wa11etRecorder1111111111111111111111111111";
const W2 = "Wa11etSenior22222222222222222222222222222";

const check = (over: Partial<Check> = {}): Check => ({
  id: "CHK-0825-6",
  batchId: "SAP-0825",
  checkedAt: "2027-02-25",
  months: 6,
  alive: 36,
  damaged: 2,
  dead: 3,
  notFound: 1,
  source: "community",
  recordedBy: W1,
  signedOffBy: W2,
  signedOffRole: "senior",
  ...over,
});

const file = (checks: Check[] = [check()], area = { lat: 41.12, lon: 28.46 }): MonitoringFile => ({
  schema: "proof-of-planting/monitoring/v1",
  updatedAt: "2027-02-26",
  sites: [{ id: "catalca", name: "Çatalca north slope", region: "İstanbul", area, species: ["Pinus nigra"], batches: ["SAP-0825"] }],
  checks,
});

const fails = (raw: unknown, re: RegExp, known?: string[]) => assert.throws(() => parseMonitoring(raw, known), re);

test("an empty file is valid", () => {
  const f = parseMonitoring({ schema: "proof-of-planting/monitoring/v1", updatedAt: "2026-10-02", sites: [], checks: [] });
  assert.equal(f.checks.length, 0);
});

test("a sound file parses, and survival counts damaged as alive and not found as lost", () => {
  const f = parseMonitoring(file(), ["SAP-0825"]);
  assert.equal(survival(f.checks[0]), 38 / 42);
  assert.equal(siteOf(f, "SAP-0825")?.id, "catalca");
});

test("a community check needs a sign-off by someone other than its recorder", () => {
  fails(file([check({ signedOffBy: undefined })]), /signed off/);
  fails(file([check({ signedOffBy: W1 })]), /signed off by the wallet that recorded it/);
  fails(file([check({ signedOffRole: "gardener" as never })]), /lead, senior or elder/);
});

test("a partner report names the partner and needs no wallet", () => {
  assert.doesNotThrow(() => parseMonitoring(file([check({ source: "partner", recordedBy: "OGM Çatalca", signedOffBy: undefined, signedOffRole: undefined })])));
});

test("tree positions cannot be published", () => {
  fails(file([{ ...check(), lat: 41.12345, lon: 28.4567 } as Check]), /tree positions are never published/);
  fails(file([{ ...check(), positions: [] } as unknown as Check]), /tree positions are never published/);
  fails(file([check()], { lat: 41.123, lon: 28.46 }), /finer than about a kilometre/);
  const withPoint = file();
  (withPoint.sites[0] as unknown as Record<string, unknown>).location = { lat: 41.1, lon: 28.4 };
  fails(withPoint, /located only by its area/);
});

test("counts and links are checked", () => {
  fails(file([check({ alive: -1 })]), /alive must be a whole number/);
  fails(file([check({ alive: 0, damaged: 0, dead: 0, notFound: 0 })]), /counts no trees/);
  fails(file([check({ batchId: "SAP-NOPE" })]), /not under any site/);
  fails(file([check({ months: 48 })]), /months must be 1 to 36/);
  fails(file(), /not a published record/, ["SAP-OTHER"]);
  fails(file([check(), check()]), /used twice/);
});

test("a batch's timeline is in order and its latest check is the last", () => {
  const f = parseMonitoring(file([check({ id: "b", months: 12, checkedAt: "2027-08-25", alive: 35, damaged: 1, dead: 5, notFound: 1 }), check({ id: "a" })]));
  assert.deepEqual(timelines(f).get("SAP-0825")!.map((c) => c.id), ["a", "b"]);
  assert.equal(latestCheck(f, "SAP-0825")!.id, "b");
  assert.equal(latestCheck(f, "SAP-NONE"), null);
  // the site's rate comes from the latest check only: 36 of 42
  assert.deepEqual(siteSurvival(f, f.sites[0]), { checked: 42, standing: 36, rate: 36 / 42 });
  assert.equal(siteSurvival(parseMonitoring(file([])), file([]).sites[0]), null);
});
