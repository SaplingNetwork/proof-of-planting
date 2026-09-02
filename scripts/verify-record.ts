/**
 * Check a batch record against its anchor on Solana.
 *
 *   npm run verify -- records/DEVNET-DEMO-001.json --sig <signature>
 *   npm run verify -- https://arweave.net/<txid> --sig <signature>
 *
 * package.json has advertised this command for some time and the file did not
 * exist, which is a poor joke in a project whose entire claim is that anyone
 * can check its work.
 *
 * WHAT IS ACTUALLY BEING PROVED
 * -----------------------------
 * A batch record is a JSON file. Its canonical form — keys ordered, whitespace
 * fixed — is hashed, and that hash is written into a Solana memo when the batch
 * is anchored. Verification re-derives the hash from the published file and
 * compares. If someone edits the file afterwards, the hash moves and this
 * command says so.
 *
 * WHERE THE FILE COMES FROM DOES NOT MATTER
 * -----------------------------------------
 * Arweave, our site, a copy someone saved years ago: the hash decides, not the
 * host. That is the point of anchoring a hash rather than a URL, and it is why
 * this accepts a path or a URL without caring which.
 */
import fs from "node:fs";
import { canonicalize, recordHash } from "../src/hash.ts";
import { validate, type BatchRecord } from "../src/schema.ts";
import { parseAnchorMemo, anchorMatches } from "../src/anchor.ts";

const args = process.argv.slice(2);
const source = args.find((a) => !a.startsWith("--"));
const flag = (name: string) => {
  const i = args.indexOf("--" + name);
  return i >= 0 ? args[i + 1] : undefined;
};
const RPC = flag("rpc") ?? process.env.RPC_URL ?? "https://api.devnet.solana.com";
const SIG = flag("sig");

const ok = (s: string) => console.log(`  ok    ${s}`);
const bad = (s: string) => console.error(`  FAIL  ${s}`);

/* Returns the exit code instead of calling process.exit.
   The first version exited mid-flight while fetch still held sockets open, and
   libuv aborted on the way out — so BOTH the verified and the tampered run came
   back as 127. A checker whose pass and fail are indistinguishable is worse than
   no checker, and this one exists to be trusted by scripts. */
async function main(): Promise<number> {
  if (!source) {
    console.error("Usage: verify-record.ts <record.json|url> --sig <signature> [--rpc <url>]");
    return 2;
  }

  // ---------------------------------------------------------------- 1. record
  let text: string;
  if (source.startsWith("http://") || source.startsWith("https://")) {
    const res = await fetch(source).catch((e: Error) => e);
    if (res instanceof Error) {
      bad(`could not reach ${source}: ${res.message}`);
      return 1;
    }
    if (!res.ok) {
      bad(`could not fetch ${source} - HTTP ${res.status}`);
      return 1;
    }
    text = await res.text();
  } else {
    if (!fs.existsSync(source)) {
      bad(`no such file: ${source}`);
      return 1;
    }
    text = fs.readFileSync(source, "utf8");
  }

  let record: BatchRecord;
  try {
    record = JSON.parse(text) as BatchRecord;
  } catch (e) {
    bad(`${source} is not JSON: ${(e as Error).message}`);
    return 1;
  }

  console.log(`\nRecord    ${source}`);
  console.log(`Batch     ${record.batchId}`);

  const problems = validate(record);
  if (problems.length) bad(`schema: ${problems.join("; ")}`);
  else ok("schema");

  // ------------------------------------------------------------------ 2. hash
  const derived = recordHash(record);
  ok(`canonical form is ${canonicalize(record).length} bytes`);
  console.log(`  hash  ${derived}`);

  if (!SIG) {
    console.log("\n  No --sig given, so nothing was compared against the chain.");
    console.log("  This printed a hash. It did not verify anything.\n");
    return problems.length ? 1 : 0;
  }

  // ---------------------------------------------------------------- 3. anchor
  const res = await fetch(RPC, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "getTransaction",
      params: [SIG, { encoding: "jsonParsed", maxSupportedTransactionVersion: 0 }],
    }),
  }).catch((e: Error) => e);
  if (res instanceof Error) {
    bad(`could not reach ${RPC}: ${res.message}`);
    return 1;
  }
  const tx = (await res.json())?.result;
  if (!tx) {
    bad(`transaction ${SIG} not found on ${RPC}`);
    return 1;
  }

  /* The memo program's parsed form is a bare string; every other instruction
     parses to an object and is not ours to read. */
  const memos: string[] = tx.transaction.message.instructions
    .map((i: { parsed?: unknown }) => i.parsed)
    .filter((x: unknown): x is string => typeof x === "string");

  const anchors = memos.map(parseAnchorMemo).filter((a) => a !== null);
  if (anchors.length === 0) {
    bad(`transaction ${SIG} carries no Sapling anchor memo`);
    return 1;
  }

  console.log(`\nAnchor    ${SIG}`);
  console.log(`  slot  ${tx.slot}   ${new Date(tx.blockTime * 1000).toISOString()}`);
  console.log(`  says  batch=${anchors[0]!.batchId} hash=${anchors[0]!.hash}`);

  // --------------------------------------------------------------- 4. verdict
  if (anchors.some((a) => anchorMatches(a!, record)) && problems.length === 0) {
    console.log(`\n  VERIFIED  ${record.batchId} matches its anchor.\n`);
    return 0;
  }
  if (anchors[0]!.batchId !== record.batchId) {
    bad(`anchor is for batch ${anchors[0]!.batchId}, not ${record.batchId}`);
  } else if (anchors[0]!.hash !== derived) {
    bad("hash differs - the record has changed since it was anchored");
    console.error(`        anchored  ${anchors[0]!.hash}`);
    console.error(`        derived   ${derived}`);
  }
  console.error("");
  return 1;
}

process.exitCode = await main();
