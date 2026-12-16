/* K1 (16 Aralik): borc "elde tutulan" ile degil, agaclarimizin kendi gecmisinden "basilan" ile hesaplanir.
   Aktarilan sertifika yeniden basilmaz; gecmis agacin sayacini tutmazsa sayim durur; listede olmayan agaca basilmaz. */

import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

import { BUBBLEGUM, jsonRpc, MintHistoryError, mintedByTrees, mintsIn, treeConfig, type Rpc } from "../src/mint-history.ts";
import { assertListedTree, certificateTrees, CERTIFICATE_TREES, parseCertificateTrees } from "../src/certificate-trees.ts";
import { addCertificateTree } from "../src/certificate-trees-file.ts";
import { allocate } from "../src/allocation.ts";
import { base58Encode } from "../src/ed25519.ts";

const TREE = "2UHDnRsLwnFyFxuGn7j78py73VGoPcPauMhvJzPNsQgv";
const OTHER_TREE = "AtL7GkQAmwaCTHxHfMLtTYJe7k9ckknnBnMwiPpzhRQa";
const CONFIG = "9Ki1RTKMkvB6nNEdsiTiu3XYQ7ZrkF2gpRHkRePzshAN";
const ISSUER = "8g4rpHzFMhydrwq9yytUwWDnzbwjNAm1uvGQBeqV6saM";
const ANN = "3MrMsaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
const BOB = "GrD6F6bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb";
const SYS = "11111111111111111111111111111111";

const DISC = { mintV1: [145, 98, 192, 118, 184, 147, 118, 104], mintToCollectionV1: [153, 18, 178, 47, 197, 158, 86, 15], mintV2: [120, 121, 23, 146, 173, 110, 199, 205], transfer: [163, 52, 200, 231, 140, 3, 69, 186] };
const data = (disc: number[]) => base58Encode(Uint8Array.from([...disc, 1, 2, 3, 4]));

/** A getTransaction ("json") answer whose instructions name accounts by address. */
function tx(ixs: { program: string; disc: number[]; accounts: string[] }[], opts: { err?: unknown; inner?: boolean } = {}) {
  const keys: string[] = [];
  const at = (k: string) => { let i = keys.indexOf(k); if (i < 0) { keys.push(k); i = keys.length - 1; } return i; };
  const built = ixs.map((ix) => ({ programIdIndex: at(ix.program), accounts: ix.accounts.map(at), data: data(ix.disc) }));
  return {
    transaction: { message: { accountKeys: keys, instructions: opts.inner ? [] : built } },
    meta: { err: opts.err ?? null, loadedAddresses: { writable: [], readonly: [] }, innerInstructions: opts.inner ? [{ index: 0, instructions: built }] : [] },
  };
}
// Account order as Bubblegum 5.1 declares it: V1 [treeConfig, leafOwner, leafDelegate, merkleTree, ...]; V2 [treeConfig, payer, authority, collAuth, leafOwner, leafDelegate, merkleTree, ...].
const mintV1 = (owner: string, tree = TREE) => ({ program: BUBBLEGUM, disc: DISC.mintV1, accounts: [CONFIG, owner, owner, tree, ISSUER, ISSUER, SYS, SYS, SYS] });
const mintColl = (owner: string, tree = TREE) => ({ program: BUBBLEGUM, disc: DISC.mintToCollectionV1, accounts: [CONFIG, owner, owner, tree, ISSUER, ISSUER, ISSUER, SYS] });
const mintV2 = (owner: string, tree = TREE) => ({ program: BUBBLEGUM, disc: DISC.mintV2, accounts: [CONFIG, ISSUER, ISSUER, SYS, owner, owner, tree, SYS] });
const transfer = (from: string, to: string) => ({ program: BUBBLEGUM, disc: DISC.transfer, accounts: [CONFIG, from, from, to, TREE] });

test("every Bubblegum mint form is read, top level or inside another program; transfers and failures mint nothing", () => {
  assert.deepEqual(mintsIn(tx([mintV1(ANN), mintColl(BOB), mintV2(ANN)]), TREE), [ANN, BOB, ANN]);
  assert.deepEqual(mintsIn(tx([mintV1(ANN)], { inner: true }), TREE), [ANN], "a CPI mint");
  assert.deepEqual(mintsIn(tx([transfer(ANN, BOB)]), TREE), [], "a transfer is not a mint");
  assert.deepEqual(mintsIn(tx([mintV1(ANN)], { err: { InstructionError: [0, "x"] } }), TREE), [], "a failed transaction minted nothing");
  assert.deepEqual(mintsIn(tx([mintV1(ANN, OTHER_TREE)]), TREE), [], "a mint into another tree is that tree's");
  assert.deepEqual(mintsIn(tx([{ ...mintV1(ANN), program: SYS }]), TREE), [], "the same bytes from another program are not a Bubblegum mint");
  assert.throws(() => mintsIn({ meta: null }, TREE), MintHistoryError);
});

/** A node serving one tree: its header, its config with a mint counter, and its history. */
function fakeChain(history: object[], numMinted: number | (() => number), opts: { configOwner?: string; badDisc?: boolean; dropTx?: number } = {}): Rpc {
  const header = new Uint8Array(64); header[0] = 1;
  header.set(bytesOf(CONFIG), 10);
  const config = () => {
    const d = new Uint8Array(96);
    d.set(opts.badDisc ? [1, 2, 3, 4, 5, 6, 7, 8] : [122, 245, 175, 248, 171, 34, 0, 207]);
    d.set(bytesOf(ISSUER), 8); d.set(bytesOf(ISSUER), 40);
    new DataView(d.buffer).setBigUint64(80, BigInt(typeof numMinted === "function" ? numMinted() : numMinted), true);
    return d;
  };
  const sigs = history.map((_, i) => `sig${i}`);
  return async (method, params) => {
    const p = params as any[];
    if (method === "getAccountInfo") {
      if (p[0] === TREE) return { value: { owner: "cmtDvXumGCrqC1Age74AVPhSRVXJMd8PJS91L8KbNCK", data: [b64(header), "base64"] } };
      if (p[0] === CONFIG) return { value: { owner: opts.configOwner ?? BUBBLEGUM, data: [b64(config()), "base64"] } };
      return { value: null };
    }
    if (method === "getSignaturesForAddress") return sigs.map((signature) => ({ signature, err: null }));
    if (method === "getTransaction") { const i = sigs.indexOf(p[0]); return i === opts.dropTx ? null : history[i]; }
    throw new Error("unexpected " + method);
  };
}
function bytesOf(addr: string): Uint8Array {
  const A = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz";
  let n = 0n; for (const c of addr) n = n * 58n + BigInt(A.indexOf(c));
  const out = new Uint8Array(32); for (let i = 31; i >= 0; i--) { out[i] = Number(n & 255n); n >>= 8n; }
  return out;
}
const b64 = (u: Uint8Array) => btoa(String.fromCharCode(...u));

test("K1: what was minted to a buyer is counted from the tree, so giving a certificate away does not make it owed again", async () => {
  // Ann paid for 3 and was minted 3, then gave 2 to Bob. Held, she has 1 and "is owed 2"; minted, she is owed nothing.
  const chain = fakeChain([tx([mintV1(ANN), mintV1(ANN), mintV1(ANN)]), tx([transfer(ANN, BOB)]), tx([transfer(ANN, BOB)])], 3);
  const r = await mintedByTrees(chain, [TREE]);
  assert.equal(r.byOwner.get(ANN), 3);
  assert.equal(r.byOwner.get(BOB) ?? 0, 0, "receiving a certificate is not being minted one");
  assert.deepEqual(r.perTree, [{ tree: TREE, minted: 3 }]);
  const plan = allocate([{ buyer: ANN, trees: 3, at: 1, signature: "o1" }], [{ buyer: ANN, certificates: r.byOwner.get(ANN)! }], 10);
  assert.equal(plan.used, 0, "nothing is minted to Ann again");
});

test("a history that does not add up to the tree's own counter stops the count instead of under-counting", async () => {
  // The tree says 4, the history shows 3: a page or a mint form was missed. Counting 3 would mint one twice.
  await assert.rejects(mintedByTrees(fakeChain([tx([mintV1(ANN), mintV1(ANN), mintV1(ANN)])], 4), [TREE]), /shows 3 certificate mint\(s\) but the tree has minted 4/);
  // A mint landing mid-read.
  let n = 2;
  await assert.rejects(mintedByTrees(fakeChain([tx([mintV1(ANN), mintV1(ANN)])], () => n++), [TREE]), /while it was being read/);
  // A transaction in the history that cannot be fetched.
  await assert.rejects(mintedByTrees(fakeChain([tx([mintV1(ANN)]), tx([mintV1(BOB)])], 2, { dropTx: 1 }), [TREE]), /could not be read/);
  // Not a Bubblegum tree, or a config this file does not know.
  await assert.rejects(treeConfig(fakeChain([], 0, { configOwner: SYS }), TREE), /not a Bubblegum tree/);
  await assert.rejects(treeConfig(fakeChain([], 0, { badDisc: true }), TREE), /not a Bubblegum V1 tree config/);
  await assert.rejects(treeConfig(fakeChain([], 0), OTHER_TREE), /does not exist/);
});

test("the RPC caller turns every failure into an error, never an empty answer", async () => {
  const answers: [RegExp, () => Promise<unknown>][] = [
    [/HTTP 429/, async () => ({ ok: false, status: 429, json: async () => ({}) })],
    [/refused getSignaturesForAddress: busy/, async () => ({ ok: true, status: 200, json: async () => ({ error: { message: "busy" } }) })],
    [/without a result/, async () => ({ ok: true, status: 200, json: async () => ({ jsonrpc: "2.0" }) })],
    [/did not answer .* with JSON/, async () => ({ ok: true, status: 200, json: async () => { throw new SyntaxError("x"); } })],
    [/could not be reached/, async () => { throw new TypeError("fetch failed"); }],
  ];
  for (const [msg, fn] of answers) {
    await assert.rejects(jsonRpc("https://rpc", fn as never)("getSignaturesForAddress", []), (e: Error) => e instanceof MintHistoryError && msg.test(e.message), String(msg));
  }
  assert.equal(await jsonRpc("https://rpc", (async () => ({ ok: true, status: 200, json: async () => ({ result: null }) })) as never)("getAccountInfo", []), null, "a null result is an answer");
});

test("the published tree list: ours on devnet, none yet on mainnet; an unlisted tree cannot be minted into", () => {
  assert.equal(certificateTrees("devnet").length, 3);
  assert.deepEqual(certificateTrees("mainnet"), []);
  assert.equal(assertListedTree("devnet", TREE).authority, ISSUER);
  assert.throws(() => assertListedTree("devnet", "FakeTree1111111111111111111111111111111111"), /not in certificate-trees\.json.*minted again/);
  assert.throws(() => assertListedTree("mainnet", TREE), /for mainnet/, "a devnet tree is not a mainnet tree");
  for (const bad of [{}, { schema: "sapling/certificate-trees/v1", devnet: [], mainnet: {} },
    { schema: "sapling/certificate-trees/v1", devnet: [{ tree: TREE, authority: ISSUER }, { tree: TREE, authority: ISSUER }], mainnet: [] },
    { schema: "sapling/certificate-trees/v1", devnet: [{ tree: "x", authority: ISSUER }], mainnet: [] }]) {
    assert.throws(() => parseCertificateTrees(bad), /certificate-trees\.json/);
  }
  assert.ok(CERTIFICATE_TREES.devnet.every((t) => t.authority));
});

test("creating a tree lists it at once, and only once", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trees-"));
  const file = path.join(dir, "certificate-trees.json");
  fs.writeFileSync(file, JSON.stringify({ schema: "sapling/certificate-trees/v1", devnet: [], mainnet: [] }));
  addCertificateTree("devnet", TREE, ISSUER, "test", file);
  addCertificateTree("devnet", TREE, ISSUER, "test", file);
  addCertificateTree("mainnet", OTHER_TREE, ISSUER, "test", file);
  const f = parseCertificateTrees(JSON.parse(fs.readFileSync(file, "utf8")));
  assert.deepEqual(f.devnet.map((t) => t.tree), [TREE]);
  assert.deepEqual(f.mainnet.map((t) => t.tree), [OTHER_TREE]);
  fs.rmSync(dir, { recursive: true });
});

test("the minting libraries load together (6ac34b0 left umi 1.5 under 1.6 helpers and every minting script died on import)", async () => {
  const { createUmi } = await import("@metaplex-foundation/umi-bundle-defaults");
  const { mplBubblegum } = await import("@metaplex-foundation/mpl-bubblegum");
  await import("@metaplex-foundation/umi-signer-wallet-adapters");
  const umi = createUmi("http://127.0.0.1:1").use(mplBubblegum());
  assert.equal(String(umi.programs.getPublicKey("mplBubblegum")), BUBBLEGUM);
});

test("every runtime dependency loads: the scripts that use them have no tests of their own to notice", async () => {
  const deps = Object.keys(JSON.parse(fs.readFileSync(new URL("../package.json", import.meta.url), "utf8")).dependencies);
  assert.ok(deps.length >= 5);
  for (const d of deps) await assert.doesNotReject(import(d), `${d} does not load`);
});
