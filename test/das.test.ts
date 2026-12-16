/* Sertifika sayımı okunamazsa asla 0 sayılmaz (0 = hepsini yeniden bas); tüm sayfalar okunur. */

import { test } from "node:test";
import { needs } from "./needs.ts";
import assert from "node:assert/strict";
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { certificatesHeld, DasError, isCertificate, searchAll } from "../src/das.ts";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const cert = (n: number) => ({ content: { metadata: { name: `SAP-DEV-002 Tree ${n}` } } });
const spam = (n: number) => ({ content: { metadata: { name: `Claim ${n} USDC` } } });

/** A DAS endpoint that serves `items` in pages of `pageSize`, recording the pages asked for. */
function fakeDas(items: unknown[], pageSize: number) {
  const pages: number[] = [];
  const fn = async (_u: string, init: { body: string }) => {
    const { params } = JSON.parse(init.body);
    pages.push(params.page);
    const from = (params.page - 1) * pageSize;
    return { ok: true, status: 200, json: async () => ({ result: { items: items.slice(from, from + pageSize) } }) };
  };
  return { fn, pages };
}

test("certificates past the first page are counted; spam is not", async () => {
  // 1,000 spam NFTs first, the 3 certificates after them: the old single page counted 0.
  const items = [...Array.from({ length: 1000 }, (_, i) => spam(i)), cert(1), cert(2), cert(3)];
  const das = fakeDas(items, 1000);
  assert.equal(await certificatesHeld("https://das", "Owner", das.fn as never), 3);
  assert.deepEqual(das.pages, [1, 2]);
  const small = fakeDas(Array.from({ length: 7 }, (_, i) => cert(i)), 3);
  assert.equal((await searchAll("https://das", {}, small.fn as never, 3)).length, 7);
  assert.deepEqual(small.pages, [1, 2, 3]);
});

test("an index that cannot be read is an error, never a count of 0", async () => {
  // Each failure carries its own reason, so the person at the desk knows what to wait for.
  const answers: [RegExp, () => Promise<unknown>][] = [
    [/HTTP 429/, async () => ({ ok: false, status: 429, json: async () => ({ result: { items: [] } }) })],
    [/refused: rate limited/, async () => ({ ok: true, status: 200, json: async () => ({ error: { code: -32000, message: "rate limited" }, result: { items: [] } }) })],
    [/did not answer with JSON/, async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("x"); } })],
    [/without a list/, async () => ({ ok: true, status: 200, json: async () => ({ result: {} }) })],
    [/could not be reached \(fetch failed\)/, async () => { throw new TypeError("fetch failed"); }],
  ];
  for (const [message, fn] of answers) {
    await assert.rejects(certificatesHeld("https://das", "Owner", fn as never), (e: Error) => e instanceof DasError && message.test(e.message), String(message));
  }
  await assert.rejects(certificatesHeld("https://das", "", (async () => ({})) as never), DasError, "no wallet");
});

test("a certificate is known by its name; anything else is not one", () => {
  assert.ok(isCertificate(cert(12)));
  for (const a of [spam(1), {}, null, { content: { metadata: { name: 5 } } }]) assert.ok(!isCertificate(a));
});

test("the minting scripts and the desk count certificates only through src/das.ts", needs("site"), () => {
  for (const f of ["scripts/fulfill-orders.ts", "scripts/mint-badges.ts"]) {
    const text = fs.readFileSync(join(ROOT, f), "utf8");
    assert.doesNotMatch(text, /method:\s*"searchAssets"/, `${f} queries DAS itself`);
  }
  const desk = fs.readFileSync(join(ROOT, "..", "Sapling Network", "sapling-v6", "ops", "index.html"), "utf8");
  assert.match(desk, /O\.certificatesHeld\(NET\.das/, "the desk no longer counts through SaplingOps");
  assert.doesNotMatch(desk, /async function certsFor/, "the desk's own fail-soft counter is back");
});
