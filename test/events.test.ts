/**
 * Dikim etkinlikleri ve yetki (proof-of-planting/events/v1).
 *
 * Dikim her zaman acik degil: bir oturum ancak yayimlanmis bir etkinlikte,
 * tarihleri icinde ve etkinligin izin verdigi bir cuzdanla kaydedildiyse
 * sayilir. Bu testler masanin kuralini (authorize), lead imzasinin baska
 * pakete tasinamadigini ve deneme oturumunun asla gercek kayit sayilmadigini
 * sinar.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";

import {
  CAPTURE_SCHEMA, PRACTICE_PROBLEM, leadMessage, openPackage, appendCapture, sealPackage, signingMessage, verifyPackage,
  type CaptureHeader, type CapturePackage, type Hasher,
} from "../src/capture.ts";
import { base58Encode, verifyEd25519 } from "../src/ed25519.ts";
import { EVENTS_SCHEMA, authorize, eventCodeHash, eventState, normalizeCode, parseEvents, whyNotJoin, type EventsFile } from "../src/events.ts";

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const bytes = (s: string) => new TextEncoder().encode(s);

function wallet() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
  return { address: base58Encode(raw), sign: (m: string) => base58Encode(new Uint8Array(sign(null, bytes(m), privateKey))) };
}

const planter = wallet(), lead = wallet(), senior = wallet(), stranger = wallet();
const AREA = { lat: 41.1, lon: 28.4, radiusM: 150 };

const FILE = (): EventsFile => parseEvents({
  schema: EVENTS_SCHEMA,
  roles: { senior: [senior.address], elder: [] },
  events: [
    { id: "EVT-DAY", name: "Planting day", species: "Pinus brutia", mode: "tree", opens: "2026-11-11T06:00:00Z", closes: "2026-11-11T18:00:00Z", area: AREA, expected: 100, requires: "lead", leads: [lead.address] },
    { id: "TASK-1", name: "Task", species: "Quercus", mode: "tree", opens: "2026-11-01T00:00:00Z", closes: "2026-11-30T00:00:00Z", requires: "senior", leads: [] },
  ],
});

async function session(opts: { event?: string; by?: ReturnType<typeof wallet>; at?: string; practice?: boolean; area?: object | null } = {}): Promise<CapturePackage> {
  const by = opts.by ?? planter;
  const header: CaptureHeader = {
    schema: CAPTURE_SCHEMA, sessionId: "evt-session-1", createdAt: opts.at ?? "2026-11-11T08:00:00.000Z",
    mode: "tree", species: "Pinus brutia", site: "Planting day",
    device: { os: "android", osVersion: "15", app: "0.1.0" },
    ...(opts.area === null ? {} : { siteArea: (opts.area ?? AREA) as never }),
    capturer: { wallet: by.address },
    ...(opts.event ? { event: { id: opts.event } } : {}),
    ...(opts.practice ? { practice: true as const } : {}),
  };
  let pkg = await openPackage(header, hash);
  const a = bytes("photo-1");
  pkg = await appendCapture(pkg, { photo: { file: "p001.jpg", sha256: await hash(a), bytes: a.length }, capturedAt: "2026-11-11T08:01:00.000Z", fix: null, tree: 1 }, hash);
  pkg = await sealPackage(pkg, { closedAt: "2026-11-11T08:05:00.000Z", track: [] }, hash);
  const message = signingMessage(pkg);
  return { ...pkg, signature: { wallet: by.address, message, signature: by.sign(message) } };
}

const signOff = (pkg: CapturePackage, by = lead): CapturePackage => {
  const message = leadMessage(pkg);
  return { ...pkg, lead: { wallet: by.address, message, signature: by.sign(message) } };
};

test("etkinlik dosyasi siki okunur: bozuk dosya bos liste degil, hata", () => {
  assert.equal(FILE().events.length, 2);
  assert.throws(() => parseEvents({ roles: { senior: [], elder: [] }, events: [] }), /schema/);
  const base = { schema: EVENTS_SCHEMA, roles: { senior: [], elder: [] } };
  const ev = { id: "EVT-X", name: "x", species: "y", mode: "tree", opens: "2026-11-11T06:00:00Z", closes: "2026-11-11T18:00:00Z", requires: "lead", leads: [lead.address] };
  assert.throws(() => parseEvents({ ...base, events: [{ ...ev, leads: [] }] }), /at least one/);
  assert.throws(() => parseEvents({ ...base, events: [{ ...ev, leads: ["not-a-wallet"] }] }), /wallet/);
  assert.throws(() => parseEvents({ ...base, events: [{ ...ev, closes: "2026-11-10T00:00:00Z" }] }), /after opens/);
  assert.throws(() => parseEvents({ ...base, events: [ev, ev] }), /twice/);
  assert.throws(() => parseEvents({ ...base, events: [{ ...ev, id: "evt lower" }] }), /id/);
  assert.throws(() => parseEvents({ ...base, roles: { senior: "x", elder: [] }, events: [] }), /list of wallets/);
});

test("katilim: tarih disinda ya da cuzdansiz olmaz; gorev yalniz Senior ve Elder'a", () => {
  const f = FILE(), [day, task] = f.events;
  const during = Date.parse("2026-11-11T09:00:00Z");
  assert.equal(eventState(day, Date.parse("2026-11-10T00:00:00Z")), "upcoming");
  assert.equal(eventState(day, Date.parse("2026-11-12T00:00:00Z")), "closed");
  assert.equal(whyNotJoin(f, day, planter.address, during), null, "etkinlige herkes katilir");
  assert.match(whyNotJoin(f, day, null, during)!, /Connect/);
  assert.match(whyNotJoin(f, day, planter.address, Date.parse("2026-11-12T00:00:00Z"))!, /closed/);
  assert.equal(whyNotJoin(f, task, senior.address, during), null);
  assert.match(whyNotJoin(f, task, planter.address, during)!, /Senior/);
});

test("etkinlikte lead imzali paket sayilir; imzasiz, yabanci imzali ya da tasinmis imza sayilmaz", async () => {
  const f = FILE();
  const pkg = await session({ event: "EVT-DAY" });
  assert.match((await authorize(f, pkg, hash)).join(), /no lead sign-off/);

  const ok = signOff(pkg);
  assert.deepEqual((await verifyPackage(ok, hash, undefined, verifyEd25519)).problems, []);
  assert.deepEqual(await authorize(f, ok, hash), []);

  assert.match((await authorize(f, signOff(pkg, stranger), hash)).join(), /not a lead/);

  // the lead's signature from one package does not fit another session
  const moved = { ...(await session({ event: "EVT-DAY", by: stranger })), lead: ok.lead };
  assert.match((await verifyPackage(moved, hash, undefined, verifyEd25519)).problems.join(), /different package/);

  // a forged signature string is a problem, not a pass
  const forged = { ...ok, lead: { ...ok.lead!, signature: planter.sign(ok.lead!.message) } };
  assert.match((await verifyPackage(forged, hash, undefined, verifyEd25519)).problems.join(), /does not verify/);
});

test("masa: etkinliksiz, tarih disi, alan disi ve yayimlanmamis etkinlik sayilmaz", async () => {
  const f = FILE();
  assert.match((await authorize(f, await session(), hash)).join(), /names no event/);
  assert.match((await authorize(f, signOff(await session({ event: "EVT-GONE" })), hash)).join(), /not in the published/);
  assert.match((await authorize(f, signOff(await session({ event: "EVT-DAY", at: "2026-11-12T08:00:00.000Z" })), hash)).join(), /outside the event/);
  assert.match((await authorize(f, signOff(await session({ event: "EVT-DAY", area: { lat: 0, lon: 0, radiusM: 150 } })), hash)).join(), /site area/);
  assert.match((await authorize(f, signOff(await session({ event: "EVT-DAY", area: null })), hash)).join(), /site area/);
});

test("gorev: Senior imzasi yeter, lead gerekmez; Senior olmayan sayilmaz", async () => {
  const f = FILE();
  assert.deepEqual(await authorize(f, await session({ event: "TASK-1", by: senior, area: null }), hash), []);
  assert.match((await authorize(f, await session({ event: "TASK-1", by: planter, area: null }), hash)).join(), /not a Senior or Elder/);
});

test("lead kendi oturumunu imzalarsa uyari; deneme oturumu her zaman sorun", async () => {
  const self = signOff(await session({ event: "EVT-DAY", by: lead }), lead);
  const r = await verifyPackage(self, hash, undefined, verifyEd25519);
  assert.deepEqual(r.problems, []);
  assert.match(r.warnings.join(), /their own session/);

  const practice = await session({ practice: true });
  assert.ok((await verifyPackage(practice, hash, undefined, verifyEd25519)).problems.includes(PRACTICE_PROBLEM));
  // the flag is in the header, so stripping it breaks the chain instead of making a real package
  const stripped = { ...practice, header: { ...practice.header, practice: undefined } } as CapturePackage;
  assert.ok((await verifyPackage(stripped, hash, undefined, verifyEd25519)).problems.some((p) => /does not link|head does not match/.test(p)));
});

test("kodlu cevrim ici etkinlik: yalniz test etkinliginde; kod basliktadir, dosyada yalniz ozeti", async () => {
  const codeHash = await eventCodeHash("EVT-ONLINE", "leaf-42", hash);
  const online = { id: "EVT-ONLINE", name: "Online test event", species: "Any plant", mode: "plot", opens: "2026-11-11T06:00:00Z", closes: "2026-11-11T18:00:00Z", requires: "code", leads: [], test: true, codeHash };
  const base = { schema: EVENTS_SCHEMA, roles: { senior: [], elder: [] } };
  const f = parseEvents({ ...base, events: [online] });
  assert.equal(f.events[0].codeHash, codeHash);
  // A code event that is not a test event would let a shared code record a planting.
  assert.throws(() => parseEvents({ ...base, events: [{ ...online, test: false }] }), /test event/);
  assert.throws(() => parseEvents({ ...base, events: [{ ...online, codeHash: "LEAF-42" }] }), /sha256/);
  assert.throws(() => parseEvents({ ...base, events: [{ ...online, requires: "lead", leads: [lead.address] }] }), /only to a code event/);

  const withCode = async (code?: string) => {
    const pkg = await session({ event: "EVT-ONLINE", area: null });
    // The code is typed in when the session opens, so it is in the hashed header; set here before hashing again.
    const header = { ...pkg.header, mode: "plot" as const, event: { id: "EVT-ONLINE", ...(code === undefined ? {} : { code }) } };
    return { ...pkg, header };
  };
  assert.deepEqual(await authorize(f, await withCode("LEAF 42"), hash), [], "buyuk-kucuk harf, bosluk ve tire fark etmez");
  assert.match((await authorize(f, await withCode("leaf-43"), hash)).join(), /not EVT-ONLINE's/);
  assert.match((await authorize(f, await withCode(), hash)).join(), /no event code/);
  assert.equal(normalizeCode(" ab-c d "), "ABCD");
});
