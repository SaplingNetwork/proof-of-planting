import { test } from "node:test";
import assert from "node:assert/strict";
import { CLOSED_TO_ALL, decide, mayReceive, VALID_DAYS, type AttestationView } from "../src/eligibility.ts";

const APPROVED = Date.parse("2026-10-03T12:00:00Z") / 1000;
const review = (over = {}) => ({ country: "DE", birthDate: "1990-05-01", screeningHit: false, approvedAt: APPROVED, ...over });

test("an adult in an open country may receive both kinds, for a year", () => {
  const e = decide(review());
  assert.deepEqual([e.work, e.holding, e.reasons], [true, true, []]);
  assert.equal(e.expiry, APPROVED + VALID_DAYS * 86_400);
});

test("the United States and sanctioned countries get nothing", () => {
  for (const country of ["US", "us", "IR", "KP", "CU", "SY"]) {
    const e = decide(review({ country }));
    assert.deepEqual([e.work, e.holding], [false, false], country);
  }
});

test("Turkey: no reward of any kind (closed to all crypto activity since 17 December 2026)", () => {
  const e = decide(review({ country: "TR" }));
  assert.deepEqual([e.work, e.holding], [false, false]);
  assert.ok(CLOSED_TO_ALL.includes("TR"));
});

test("under 18 on the day of approval, or no birth date, closes both", () => {
  assert.equal(decide(review({ birthDate: "2008-10-04" })).work, false, "turns 18 the day after");
  assert.equal(decide(review({ birthDate: "2008-10-03" })).work, true, "turns 18 that day");
  assert.equal(decide(review({ birthDate: "" })).holding, false);
});

test("a screening hit or a missing country closes both", () => {
  assert.deepEqual([decide(review({ screeningHit: true })).work, decide(review({ country: "" })).work], [false, false]);
});

test("mayReceive checks signer, expiry, rules version and kind", () => {
  const ISSUER = "Issuer11111111111111111111111111111111111111";
  const a: AttestationView = { work: true, holding: false, rules: 1, expiry: APPROVED + 100, signer: ISSUER };
  assert.ok(mayReceive(a, "work", APPROVED, [ISSUER]));
  assert.ok(!mayReceive(a, "holding", APPROVED, [ISSUER]), "holding closed");
  assert.ok(!mayReceive(a, "work", APPROVED + 100, [ISSUER]), "expired");
  assert.ok(!mayReceive(a, "work", APPROVED, ["Someone"]), "not our signer");
  assert.ok(!mayReceive({ ...a, rules: 2 }, "work", APPROVED, [ISSUER]), "rules newer than this code");
  assert.ok(!mayReceive(null, "work", APPROVED, [ISSUER]), "no attestation");
});
