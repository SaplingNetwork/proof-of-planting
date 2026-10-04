/* Didit sonucu: yalniz acik bir evet ya da hayir karar verir; en kapali ulke belirler; baska cuzdanin oturumu kullanilamaz. */

import { test } from "node:test";
import assert from "node:assert/strict";

import { ALPHA3, documentFingerprint, personFingerprint, reviewFromDidit, type DiditDecision } from "../src/didit.ts";
import { decide } from "../src/eligibility.ts";

const W = "7iuiwJWKNCqWm6xx9YCLu8q9RLtMUBPumMuFDCtoLRWm";
const SALT = "a-long-test-salt-0123456789";
const NOW = Date.parse("2026-10-03T12:00:00Z") / 1000;
const ok = [{ status: "Approved" }];

const base = (over: Partial<DiditDecision> = {}, id: Record<string, unknown> = {}, ip = "DE"): DiditDecision => ({
  session_id: "11111111-2222-3333-4444-555555555555",
  status: "Approved",
  vendor_data: W,
  id_verifications: [{ status: "Approved", date_of_birth: "1990-05-01", issuing_state: "DEU", nationality: "DEU", document_number: "C01X00T47", full_name: "Erika Mustermann", ...id }],
  liveness_checks: ok,
  face_matches: ok,
  aml_screenings: [{ status: "Approved", total_hits: 0 }],
  ip_analyses: [{ ip_country_code: ip, is_vpn_or_tor: false }],
  ...over,
});

test("a clear approval becomes a review, and the rules open work and holding", () => {
  const o = reviewFromDidit(base(), W, NOW, SALT);
  assert.equal(o.kind, "decided");
  if (o.kind !== "decided") return;
  assert.deepEqual(o.review, { country: "DE", birthDate: "1990-05-01", screeningHit: false, approvedAt: NOW });
  const e = decide(o.review);
  assert.equal(e.work, true);
  assert.equal(e.holding, true);
});

test("the most closed country decides: a US nationality or a US connection closes everything", () => {
  for (const [id, ip] of [[{ nationality: "USA" }, "DE"], [{}, "US"], [{ issuing_state: "IRN", nationality: "IRN" }, "DE"]] as const) {
    const o = reviewFromDidit(base({}, id, ip), W, NOW, SALT);
    assert.equal(o.kind, "decided");
    if (o.kind === "decided") assert.equal(decide(o.review).work, false, JSON.stringify([id, ip]));
  }
  const tr = reviewFromDidit(base({}, { issuing_state: "TUR", nationality: "TUR" }, "TR"), W, NOW, SALT);
  assert.equal(tr.kind, "decided");
  if (tr.kind === "decided") {
    const e = decide(tr.review);
    assert.deepEqual([e.work, e.holding], [true, false], "Turkey: work rewards yes, holding rewards no");
  }
});

test("a sanctions hit closes both", () => {
  const o = reviewFromDidit(base({ aml_screenings: [{ status: "Declined", total_hits: 1 }] }), W, NOW, SALT);
  assert.equal(o.kind, "decided");
  if (o.kind === "decided") assert.equal(decide(o.review).work, false);
});

test("false positives Didit already set aside do not count as a hit", () => {
  const o = reviewFromDidit(base({ aml_screenings: [{ status: "Approved", total_hits: 3 }] }), W, NOW, SALT);
  assert.equal(o.kind, "decided");
  if (o.kind === "decided") assert.equal(decide(o.review).work, true);
  assert.equal(reviewFromDidit(base({ aml_screenings: [{ status: "Not Started" }] }), W, NOW, SALT).kind, "wait");
});

test("anything unclear waits instead of deciding", () => {
  const waits: Partial<DiditDecision>[] = [
    { status: "In Review" },
    { status: "Not Started" },
    { liveness_checks: [{ status: "Declined" }] },
    { face_matches: null },
    { aml_screenings: null },
    { aml_screenings: [{ status: "In Review", total_hits: 1 }] },
    { ip_analyses: [{ ip_country_code: "NL", is_vpn_or_tor: true }] },
  ];
  for (const w of waits) assert.equal(reviewFromDidit(base(w), W, NOW, SALT).kind, "wait", JSON.stringify(w));
  assert.equal(reviewFromDidit(base({}, { issuing_state: "ZZZ" }), W, NOW, SALT).kind, "wait");
  assert.equal(reviewFromDidit(base({}, { date_of_birth: null }), W, NOW, SALT).kind, "wait");
  assert.equal(reviewFromDidit(base({}, { full_name: null, first_name: null, last_name: null }), W, NOW, SALT).kind, "wait", "no name: the operator looks");
  assert.equal(reviewFromDidit(base({ status: "Declined" }), W, NOW, SALT).kind, "declined");
});

test("a session made for another wallet cannot be used", () => {
  assert.throws(() => reviewFromDidit(base({ vendor_data: "DZnpyrsmVJhYrjDB4mHSgM9ydJyDYT8ZRnmFftryjENs" }), W, NOW, SALT), /was made for/);
  assert.throws(() => reviewFromDidit(base({ vendor_data: null }), W, NOW, SALT), /no wallet/);
});

test("the document fingerprint finds the same document, and reveals nothing without the salt", () => {
  const a = documentFingerprint(SALT, "DEU", "C01X00T47");
  assert.equal(a, documentFingerprint(SALT, "deu", "c01x 00t47"));
  assert.notEqual(a, documentFingerprint(SALT, "DEU", "C01X00T48"));
  assert.notEqual(a, documentFingerprint(SALT + "x", "DEU", "C01X00T47"));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.throws(() => documentFingerprint("short", "DEU", "1"), /at least 16/);
});

test("the same person on another document gives the same person fingerprint", () => {
  const card = reviewFromDidit(base({}, { full_name: "Efe Kaan Açıkyıldız", document_number: "A11111111" }), W, NOW, SALT);
  const passport = reviewFromDidit(base({}, { full_name: null, first_name: "EFE KAAN", last_name: "ACIKYILDIZ", document_number: "U22222222", issuing_state: "TUR", nationality: "TUR" }), W, NOW, SALT);
  assert.equal(card.kind, "decided");
  assert.equal(passport.kind, "decided");
  if (card.kind !== "decided" || passport.kind !== "decided") return;
  assert.notEqual(card.fingerprint, passport.fingerprint, "two documents");
  assert.equal(card.person, passport.person, "one person: accents, case and word order do not matter");
  assert.equal(personFingerprint(SALT, "Kaan Efe İnce", "1990-05-01"), personFingerprint(SALT, "INCE KAAN EFE", "1990-05-01"));
  assert.notEqual(personFingerprint(SALT, "Kaan Efe", "1990-05-01"), personFingerprint(SALT, "Kaan Efe", "1990-05-02"), "another birth date, another person");
  assert.throws(() => personFingerprint(SALT, " -- ", "1990-05-01"), /no name/);
});

test("the country table covers every ISO country once", () => {
  assert.equal(Object.keys(ALPHA3).length, 250);
  assert.equal(new Set(Object.values(ALPHA3)).size, 250);
  for (const [a3, a2] of [["USA", "US"], ["TUR", "TR"], ["PRK", "KP"], ["KOR", "KR"], ["GBR", "GB"], ["CHE", "CH"], ["SRB", "RS"]])
    assert.equal(ALPHA3[a3], a2);
});
