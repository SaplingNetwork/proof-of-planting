// needs: site
/* RPC aktarıcısı: yalnız kendi sayfalarımız (ve Origin göndermeyen uygulama, dosyadan açılan doğrulayıcı) kullanabilir; JSON şart; adres başına dakikada sınır. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const HERE = dirname(fileURLToPath(import.meta.url));
const rpc = await import(pathToFileURL(join(HERE, "..", "..", "Sapling Network", "sapling-v6", "functions", "api", "rpc.js")).href);

const BODY = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "getTokenSupply", params: ["x"] });
const req = (headers: Record<string, string>, ip = "9.9.9.9") =>
  new Request("https://sapling.network/api/rpc?network=devnet", { method: "POST", body: BODY, headers: { "CF-Connecting-IP": ip, ...headers } });

test("only our own pages, the app and the file verifier get through; a foreign page gets no CORS grant", async () => {
  const store = new Map<string, string>();
  const g = globalThis as { caches?: unknown };
  const realCaches = g.caches, realFetch = globalThis.fetch;
  g.caches = { default: { match: async (k: Request) => (store.has(k.url) ? new Response(store.get(k.url)) : undefined), put: async (k: Request, v: Response) => void store.set(k.url, await v.text()) } };
  let upstream = 0;
  globalThis.fetch = (async () => { upstream++; return new Response('{"result":1}'); }) as typeof fetch;
  const env = { HELIUS_KEY: "k" };
  try {
    const json = { "Content-Type": "application/json" };
    assert.equal((await rpc.onRequestPost({ request: req({ ...json, Origin: "https://evil.example" }), env })).status, 403);
    assert.equal((await rpc.onRequestPost({ request: req({ Origin: "https://sapling.network", "Content-Type": "text/plain" }), env })).status, 415);
    const own = await rpc.onRequestPost({ request: req({ ...json, Origin: "https://sapling.network" }), env });
    assert.equal(own.status, 200);
    assert.equal(own.headers.get("access-control-allow-origin"), "https://sapling.network");
    assert.equal((await rpc.onRequestPost({ request: req(json), env })).status, 200, "the app sends no Origin");
    assert.equal((await rpc.onRequestPost({ request: req({ ...json, Origin: "null" }), env })).status, 200, "the verifier opened from a file");
    assert.equal(upstream, 3);
    assert.equal(rpc.onRequestOptions({ request: req({ Origin: "https://evil.example" }) }).status, 403);
    assert.equal(rpc.onRequestOptions({ request: req({ Origin: "https://sapling.network" }) }).headers.get("access-control-allow-origin"), "https://sapling.network");
    for (let i = 0; i < rpc.PER_MINUTE; i++) await rpc.onRequestPost({ request: req(json, "8.8.8.8"), env });
    assert.equal((await rpc.onRequestPost({ request: req(json, "8.8.8.8"), env })).status, 429);
  } finally {
    globalThis.fetch = realFetch;
    g.caches = realCaches;
  }
});

test("the scripts can ask the relay which network it is on; writes stay refused", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response('{"result":"EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG"}')) as typeof fetch;
  const ask = (method: string) => rpc.onRequestPost({
    request: new Request("https://sapling.network/api/rpc?network=devnet", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: 1, method }), headers: { "Content-Type": "application/json" } }),
    env: { HELIUS_KEY: "k" },
  });
  try {
    assert.equal((await ask("getGenesisHash")).status, 200);
    assert.equal((await ask("sendTransaction")).status, 403);
  } finally {
    globalThis.fetch = realFetch;
  }
});
