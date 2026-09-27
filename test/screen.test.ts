/* Fidan taramasi: once hash eslesmesi, sonra siniflandirici; sonuc yalniz uyari.
   Uc ayri sonuc ayri raporlanmali: fidan var / emin degil / hic taranamadi.
   Ag hatasi ya da okunamayan cevap asla "gecti" olmamali. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";

import { CAPTURE_SCHEMA, appendCapture, openPackage, type CapturePackage, type Hasher } from "../src/capture.ts";
import { parseVerdict, screenPackage, type Classifier, type ScreenVerdict } from "../src/screen.ts";
import { workersAiClassifier, WORKERS_AI_VISION_MODEL } from "../src/screen-workers-ai.ts";

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const T = (s: number) => `2026-11-11T08:00:${String(s).padStart(2, "0")}.000Z`;
const bytes = (s: string) => new TextEncoder().encode(s);

async function pkgWith(files: Record<string, string>): Promise<CapturePackage> {
  let pkg = await openPackage({
    schema: CAPTURE_SCHEMA, sessionId: "s", createdAt: T(0), mode: "plot",
    species: "Pinus brutia", site: "test", device: { os: "android", osVersion: "15", app: "0.1.0" },
  }, hash);
  let i = 0;
  for (const [file, content] of Object.entries(files)) {
    const b = bytes(content);
    pkg = await appendCapture(pkg, {
      photo: { file, sha256: await hash(b), bytes: b.length }, capturedAt: T(++i),
      fix: { lat: 41.1, lon: 28.4, accuracy: 5, altitude: null, heading: null, mocked: false, fixAt: T(i) },
    }, hash);
  }
  return pkg;
}

test("parseVerdict: kod blogu ve duzyazi icindeki JSON'u buluyor, buyuk harfi kabul ediyor", () => {
  assert.deepEqual(parseVerdict('```json\n{"sapling":"YES","reason":"sapling in soil"}\n```'),
    { sapling: "yes", reason: "sapling in soil" });
  assert.deepEqual(parseVerdict('Sure. {"sapling": "no", "reason": "a screen"} Hope that helps.'),
    { sapling: "no", reason: "a screen" });
  assert.deepEqual(parseVerdict('{"sapling":"unclear"}'), { sapling: "unclear", reason: "no reason given" });
});

test("parseVerdict: okunamayan ya da gecersiz cevap 'unclear' oluyor, asla 'yes' degil", () => {
  for (const t of ["yes", "I think there is a sapling", '{"sapling":"maybe"}', '{"sapling": yes}', "", '{"reason":"x"}']) {
    const v = parseVerdict(t);
    assert.equal(v.sapling, "unclear", t);
    assert.match(v.reason, /^unreadable answer/, t);
  }
});

test("screenPackage: fidan / yok / belirsiz / taranamadi ayri sayiliyor ve ayri yaziliyor", async () => {
  const pkg = await pkgWith({
    "a.jpg": "sapling", "b.jpg": "empty field", "c.jpg": "dark", "d.jpg": "boom",
    "e.jpg": "tampered", "f.heic": "heic", "g.jpg": "missing",
  });
  const disk: Record<string, Uint8Array> = {
    "a.jpg": bytes("sapling"), "b.jpg": bytes("empty field"), "c.jpg": bytes("dark"), "d.jpg": bytes("boom"),
    "e.jpg": bytes("tampered!"), "f.heic": bytes("heic"),
  };
  const asked: string[] = [];
  const answers: Record<string, ScreenVerdict> = {
    sapling: { sapling: "yes", reason: "sapling in soil" },
    "empty field": { sapling: "no", reason: "bare soil only" },
    dark: { sapling: "unclear", reason: "too dark" },
  };
  const classify: Classifier = async (img, mime) => {
    const s = new TextDecoder().decode(img);
    asked.push(s);
    assert.equal(mime, "image/jpeg");
    if (s === "boom") throw new Error("network down");
    return answers[s];
  };
  const read = async (f: string) => {
    if (!disk[f]) throw new Error(`ENOENT ${f}`);
    return disk[f];
  };
  const r = await screenPackage(pkg, read, classify, hash);

  assert.deepEqual(r.counts, { yes: 1, no: 1, unclear: 1, failed: 4 });
  assert.deepEqual(asked, ["sapling", "empty field", "dark", "boom"], "degistirilmis fotograf siniflandiriciya gitmemeli");
  const w = r.warnings.join("\n");
  assert.match(w, /entry 2: no sapling seen — bare soil only/);
  assert.match(w, /entry 3: unclear — too dark/);
  assert.match(w, /entry 4: NOT SCREENED — classifier failed: network down/);
  assert.match(w, /entry 5: NOT SCREENED — photo file does not match the sha256/);
  assert.match(w, /entry 6: NOT SCREENED — unsupported image type/);
  assert.match(w, /entry 7: NOT SCREENED — photo could not be read/);
  assert.doesNotMatch(w, /entry 1\b/, "fidan goruldugunde uyari olmamali");
});

test("screenPackage: paketteki tehlikeli ad okunmuyor bile", async () => {
  const pkg = await pkgWith({ "../../etc.jpg": "x" });
  const reads: string[] = [];
  const r = await screenPackage(pkg, async (f) => { reads.push(f); return bytes("x"); },
    async () => ({ sapling: "yes", reason: "" }), hash);
  assert.deepEqual(reads, []);
  assert.match(r.warnings[0], /NOT SCREENED — unsafe file name/);
});

test("screenPackage: bos paket 'temiz' gorunmuyor", async () => {
  const r = await screenPackage(await pkgWith({}), async () => new Uint8Array(), async () => ({ sapling: "yes", reason: "" }), hash);
  assert.deepEqual(r.warnings, ["no photos to screen"]);
});

test("Workers AI: istek bicimi — uc nokta, anahtar, model, data URI", async () => {
  let seen: { url: string; init: RequestInit } | null = null;
  const fakeFetch = (async (url: string, init: RequestInit) => {
    seen = { url, init };
    return new Response(JSON.stringify({ choices: [{ message: { content: '{"sapling":"yes","reason":"ok"}' } }] }));
  }) as unknown as typeof fetch;
  const classify = workersAiClassifier({ accountId: "acc123", apiToken: "tok", fetch: fakeFetch });
  const img = new Uint8Array([0xff, 0xd8, 0xff, 0x00, 0x10]);
  assert.deepEqual(await classify(img, "image/jpeg"), { sapling: "yes", reason: "ok" });

  assert.ok(seen);
  const { url, init } = seen as { url: string; init: RequestInit };
  assert.equal(url, "https://api.cloudflare.com/client/v4/accounts/acc123/ai/v1/chat/completions");
  assert.equal((init.headers as Record<string, string>).Authorization, "Bearer tok");
  const body = JSON.parse(init.body as string);
  assert.equal(body.model, WORKERS_AI_VISION_MODEL);
  const part = body.messages[0].content.find((p: { type: string }) => p.type === "image_url");
  assert.equal(part.image_url.url, `data:image/jpeg;base64,${Buffer.from(img).toString("base64")}`);
});

test("Workers AI: hata ve bos cevap firlatiyor, taramada NOT SCREENED oluyor", async () => {
  const reply = (status: number, body: string) =>
    (async () => new Response(body, { status })) as unknown as typeof fetch;
  const img = new Uint8Array([1]);
  await assert.rejects(workersAiClassifier({ accountId: "a", apiToken: "t", fetch: reply(401, "bad token") })(img, "image/jpeg"), /Workers AI 401: bad token/);
  await assert.rejects(workersAiClassifier({ accountId: "a", apiToken: "t", fetch: reply(200, "<html>") })(img, "image/jpeg"), /not JSON/);
  await assert.rejects(workersAiClassifier({ accountId: "a", apiToken: "t", fetch: reply(200, '{"choices":[]}') })(img, "image/jpeg"), /no message text/);

  const pkg = await pkgWith({ "a.jpg": "x" });
  const r = await screenPackage(pkg, async () => bytes("x"),
    workersAiClassifier({ accountId: "a", apiToken: "t", fetch: reply(500, "overloaded") }), hash);
  assert.deepEqual(r.counts, { yes: 0, no: 0, unclear: 0, failed: 1 });
  assert.match(r.warnings[0], /NOT SCREENED — classifier failed: Workers AI 500/);
});
