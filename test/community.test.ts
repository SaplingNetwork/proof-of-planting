/**
 * Topluluk: kademe merdiveni ve saha liderlik tablosu (proof-of-planting/community/v1).
 *
 * Tablo satin alinan agaci degil, dikilip belgelenen agaci ve dogrulanan
 * partiyi sayar; yalniz masanin kabul edecegi paketlerden kurulur. Senior ve
 * Elder satin alinmaz, yayimlanan listeden gelir.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

import { CAPTURE_SCHEMA, leadMessage, openPackage, appendCapture, sealPackage, signingMessage, type CaptureHeader, type CapturePackage, type Hasher } from "../src/capture.ts";
import { COMMUNITY_SCHEMA, LADDER, nextRank, parseCommunity, rankOf, tally } from "../src/community.ts";
import { base58Encode } from "../src/ed25519.ts";
import { EVENTS_SCHEMA, parseEvents } from "../src/events.ts";

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const bytes = (s: string) => new TextEncoder().encode(s);
function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
  return { address: base58Encode(raw), sign: (m: string) => base58Encode(new Uint8Array(sign(null, bytes(m), privateKey))) };
}
const ana = wallet(), ben = wallet(), lead = wallet(), senior = wallet(), elder = wallet();

const FILE = parseEvents({
  schema: EVENTS_SCHEMA,
  roles: { senior: [senior.address], elder: [elder.address] },
  events: [{ id: "EVT-NOV", name: "November", species: "Pinus brutia", mode: "tree", opens: "2026-11-01T00:00:00Z", closes: "2026-12-31T00:00:00Z", requires: "lead", leads: [lead.address] }],
});

let n = 0;
async function session(by: ReturnType<typeof wallet>, trees: number, o: { closed?: string; event?: string | null; signedOffBy?: ReturnType<typeof wallet> | null } = {}): Promise<CapturePackage> {
  const closed = o.closed ?? "2026-11-11T09:00:00.000Z";
  const header: CaptureHeader = {
    schema: CAPTURE_SCHEMA, sessionId: `community-${++n}`, createdAt: closed.replace("T09", "T08"), mode: "tree", species: "Pinus brutia", site: "November",
    device: { os: "android", osVersion: "15", app: "0.1.0" }, capturer: { wallet: by.address },
    ...(o.event === null ? {} : { event: { id: o.event ?? "EVT-NOV" } }),
  };
  let pkg = await openPackage(header, hash);
  for (let i = 1; i <= trees; i++) {
    const a = bytes(`${header.sessionId}-${i}`);
    pkg = await appendCapture(pkg, { photo: { file: `p${i}.jpg`, sha256: await hash(a), bytes: a.length }, capturedAt: closed.replace("T09", "T08"), fix: null, tree: i }, hash);
  }
  pkg = await sealPackage(pkg, { closedAt: closed, track: [] }, hash);
  const m = signingMessage(pkg);
  pkg = { ...pkg, signature: { wallet: by.address, message: m, signature: by.sign(m) } };
  const so = o.signedOffBy === undefined ? lead : o.signedOffBy;
  if (!so) return pkg;
  const lm = leadMessage(pkg);
  return { ...pkg, lead: { wallet: so.address, message: lm, signature: so.sign(lm) } };
}

test("tablo: dikilen agac imzalayana, dogrulanan parti lead'e; siralama agaca gore", async () => {
  const rows = await tally([await session(ana, 7), await session(ben, 12), await session(ana, 3)], FILE, "2026-11", hash);
  assert.deepEqual(rows.map((r) => [r.wallet, r.trees, r.sessions, r.verified]), [
    [ben.address, 12, 1, 0],
    [ana.address, 10, 2, 0],
    [lead.address, 0, 0, 3],
  ]);
});

test("tablo: sayilmayan paketler girmez; lead kendi oturumunu dogrulamis sayilmaz", async () => {
  const rows = await tally(
    [
      await session(ana, 5, { signedOffBy: null }),                     // no lead sign-off
      await session(ana, 5, { event: null, signedOffBy: null }),        // no event
      await session(ana, 5, { closed: "2026-12-02T09:00:00.000Z" }),    // another month
      await session(ana, 5, { signedOffBy: ben }),                      // signed off by a non-lead
      await session(lead, 4, { signedOffBy: lead }),                    // lead's own session: trees count, no verification
    ],
    FILE, "2026-11", hash,
  );
  assert.deepEqual(rows, [{ wallet: lead.address, trees: 4, sessions: 1, verified: 0 }]);
});

test("kademe: Senior ve Elder listeden gelir, satin alinmaz; Gardener icin stake de gerekir", () => {
  assert.equal(rankOf(FILE, ana.address, { trees: 0, staking: false }), "seed");
  assert.equal(rankOf(FILE, ana.address, { trees: 5, staking: false }), "sprout");
  assert.equal(rankOf(FILE, ana.address, { trees: 10_000, staking: false }), "sprout", "agac almak Gardener'dan oteye tasimaz, stake'siz Gardener da olmaz");
  assert.equal(rankOf(FILE, ana.address, { trees: 25, staking: true }), "gardener");
  assert.equal(rankOf(FILE, ana.address, { trees: 10_000, staking: true }), "gardener");
  assert.equal(rankOf(FILE, senior.address, { trees: 0, staking: false }), "senior");
  assert.equal(rankOf(FILE, elder.address, { trees: 0, staking: false }), "elder");
  assert.equal(rankOf(null, senior.address, { trees: 0, staking: false }), "seed", "liste okunamadiysa kimse secilmis sayilmaz");
  assert.deepEqual(LADDER.map((l) => l.rank), ["seed", "sprout", "gardener", "senior", "elder"]);
});

test("sonraki kademe: ne eksik, acik yazilir", () => {
  assert.deepEqual(nextRank("seed", { trees: 3, staking: false }), { next: LADDER[1], need: "2 more trees", progress: 0.6 });
  assert.equal(nextRank("seed", { trees: 4, staking: false })!.need, "1 more tree");
  assert.equal(nextRank("sprout", { trees: 30, staking: false })!.need, "an active staking position");
  assert.match(nextRank("gardener", { trees: 30, staking: true })!.need, /leaderboard/);
  assert.equal(nextRank("elder", { trees: 0, staking: false }), null);
});

test("topluluk dosyasi siki okunur", () => {
  const ok = { schema: COMMUNITY_SCHEMA, month: "2026-11", generated: "2026-11-12T10:00:00Z", leaderboard: [{ wallet: ana.address, trees: 3, sessions: 1, verified: 0 }] };
  assert.equal(parseCommunity(ok).leaderboard.length, 1);
  assert.throws(() => parseCommunity({ ...ok, schema: "x" }), /schema/);
  assert.throws(() => parseCommunity({ ...ok, month: "November" }), /month/);
  assert.throws(() => parseCommunity({ ...ok, leaderboard: [{ wallet: "nope", trees: 1, sessions: 1, verified: 0 }] }), /wallet/);
  assert.throws(() => parseCommunity({ ...ok, leaderboard: [ok.leaderboard[0], ok.leaderboard[0]] }), /twice/);
  assert.throws(() => parseCommunity({ ...ok, leaderboard: [{ wallet: ana.address, trees: -1, sessions: 1, verified: 0 }] }), /whole numbers/);
});
