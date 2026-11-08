/**
 * The reward gate on chain: our SAS credential, its schema, and per-wallet
 * attestations that say which rewards a verified person may receive.
 * Rules: src/eligibility.ts. Nothing personal is written on chain.
 *
 *   node --experimental-strip-types scripts/kyc.ts setup
 *       creates the credential and the schema (once per network)
 *   ... kyc.ts attest <wallet> --country=DE --birth=1990-05-01 [--hit]
 *       decides from a review and writes the wallet's attestation (replaces an old one)
 *   ... kyc.ts check <wallet>
 *       prints what the wallet may receive now
 *   ... kyc.ts revoke <wallet>
 *       closes the wallet's attestation
 *
 * WITH DIDIT (the beta's identity check, src/didit.ts)
 *   ... kyc.ts didit-link <wallet> --testers=<file>
 *       opens a Didit session for the wallet and prints its link; the session
 *       id is kept on the tester's row so the result can be read later
 *   ... kyc.ts didit-attest <wallet> --testers=<file>
 *       reads the result, decides, writes (or closes) the attestation, then
 *       DELETES the session at Didit — document, selfie and extracted data
 *   ... kyc.ts didit-delete <wallet> --testers=<file>
 *       deletes the session at Didit, if an earlier delete did not go through
 *   ... kyc.ts didit-sweep --testers=<file>
 *       deletes every session at Didit that is not waiting for a decision on
 *       the list: wallets not on it (the app lets anyone with a wallet start a
 *       check), and extra sessions of testers already decided
 *
 * A tester can start the check from the app (Community → Rewards), which
 * opens the session through the site (functions/api/kyc-session.js); then no
 * session id is on the list, and didit-attest finds the newest session for
 * the wallet at Didit.
 *
 *   .env (git-ignored) holds DIDIT_API_KEY, DIDIT_WORKFLOW_ID and DIDIT_SALT
 *   (a long random secret for the document fingerprint; never change it
 *   during a beta, or a second wallet of the same person goes unnoticed).
 *
 * Until the KYC provider is connected, `attest` takes the review by hand —
 * for testing on devnet. On mainnet the provider's webhook will call the same
 * decide() and the same attestation code.
 *
 *   KYC_ISSUER=.kyc-issuer-key.json   signs for the credential (created if missing)
 *   PAYER=.devnet-key.json             pays rent and fees
 *   RPC_URL / WS_URL                   default: public devnet
 */
import fs from "node:fs";
import { Keypair } from "@solana/web3.js";
import {
  address, appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createSolanaRpc,
  createSolanaRpcSubscriptions, createTransactionMessage, getSignatureFromTransaction, pipe,
  sendAndConfirmTransactionFactory, setTransactionMessageFeePayerSigner,
  setTransactionMessageLifetimeUsingBlockhash, signTransactionMessageWithSigners, type Instruction, type KeyPairSigner,
} from "@solana/kit";
import {
  deriveAttestationPda, deriveCredentialPda, deriveSchemaPda, fetchMaybeAttestation, fetchMaybeCredential,
  fetchMaybeSchema, fetchSchema, getCloseAttestationInstruction, getCreateAttestationInstruction,
  getCreateCredentialInstruction, getCreateSchemaInstruction, serializeAttestationData, deserializeAttestationData,
} from "sas-lib";
import {
  CREDENTIAL_NAME, decide, mayReceive, SCHEMA_FIELDS, SCHEMA_LAYOUT, SCHEMA_NAME, SCHEMA_VERSION, type Eligibility,
} from "../src/eligibility.ts";
import { reviewFromDidit, type DiditDecision } from "../src/didit.ts";
import { parseBetaFile, type BetaFile, type Tester } from "../src/beta.ts";
import { detectNetwork } from "../src/treasury.ts";

if (fs.existsSync(".env")) process.loadEnvFile(".env");

process.on("uncaughtException", (e: any) => {
  console.error(`\n✗ ${e?.message ?? e}`);
  process.exitCode = 1;
});

const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const WS_URL = process.env.WS_URL ?? RPC_URL.replace(/^http/, "ws");
/* Asked of the node (genesis hash), not read from the URL: a mainnet node whose
   address lacks the word "mainnet" used to walk past this guard. */
if ((await detectNetwork(RPC_URL)).name === "mainnet" && process.env.MAINNET !== "1") {
  throw new Error("mainnet needs MAINNET=1 and a provider-backed review; this script is for devnet testing");
}
const ISSUER_FILE = process.env.KYC_ISSUER ?? ".kyc-issuer-key.json";
const PAYER_FILE = process.env.PAYER ?? ".devnet-key.json";

const rpc = createSolanaRpc(RPC_URL);
const rpcSubscriptions = createSolanaRpcSubscriptions(WS_URL);
const send = sendAndConfirmTransactionFactory({ rpc, rpcSubscriptions });

async function signer(file: string, create = false): Promise<KeyPairSigner> {
  if (!fs.existsSync(file)) {
    if (!create) throw new Error(`${file} not found`);
    fs.writeFileSync(file, JSON.stringify(Array.from(Keypair.generate().secretKey)));
    console.log(`  created ${file} (git-ignored; back it up — it is the only key that can sign attestations)`);
  }
  return createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(fs.readFileSync(file, "utf8"))));
}

async function run(payer: KeyPairSigner, ixs: Instruction[]): Promise<string> {
  const { value: blockhash } = await rpc.getLatestBlockhash().send();
  const msg = pipe(
    createTransactionMessage({ version: 0 }),
    (m) => setTransactionMessageFeePayerSigner(payer, m),
    (m) => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    (m) => appendTransactionMessageInstructions(ixs, m),
  );
  const tx = await signTransactionMessageWithSigners(msg);
  await send(tx as never, { commitment: "confirmed" });
  return getSignatureFromTransaction(tx);
}

const [cmd, walletArg] = process.argv.slice(2);
const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=")[1];

// ---------------------------------------------------------------- Didit and the testers file
// DIDIT_URL only for a local stand-in during tests; the real service otherwise.
const DIDIT = process.env.DIDIT_URL ?? "https://verification.didit.me/v3";
function need(name: string): string {
  const v = process.env[name];
  if (!v) throw new Error(`${name} is not set: put it in proof-of-planting/.env (git-ignored)`);
  return v;
}
async function didit<T>(method: string, path: string, body?: unknown): Promise<T | null> {
  const r = await fetch(DIDIT + path, {
    method,
    headers: { "x-api-key": need("DIDIT_API_KEY"), "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`Didit ${method} ${path} answered ${r.status}`);
  return text ? (JSON.parse(text) as T) : null;
}
const TESTERS = flag("testers");
function readTesters(): BetaFile {
  if (!TESTERS) throw new Error("--testers=<file> is needed: the session id and the result are kept on the tester's row");
  return parseBetaFile(JSON.parse(fs.readFileSync(TESTERS, "utf8")));
}
function testerOf(f: BetaFile, wallet: string): Tester {
  const t = f.testers.find((x) => x.wallet === wallet);
  if (!t) throw new Error(`${wallet} is not on the testers list`);
  return t;
}
function writeTesters(f: BetaFile): void {
  const checked = parseBetaFile(f);
  const tmp = TESTERS + ".tmp";
  fs.writeFileSync(tmp, JSON.stringify(checked, null, 2) + "\n");
  fs.renameSync(tmp, TESTERS!);
}
const today = () => new Date().toISOString().slice(0, 10);

type Listed = { session_id: string; vendor_data: string | null; status: string };
async function listSessions(query: string): Promise<Listed[]> {
  const out: Listed[] = [];
  for (let offset = 0; ; offset += 100) {
    const page = await didit<{ results: Listed[]; next: string | null }>("GET", `/sessions/?limit=100&offset=${offset}${query}`);
    if (!page) throw new Error("Didit returned no list");
    // Only the id, the wallet and the status are kept from each row; the rest stays unread.
    out.push(...page.results.map((r) => ({ session_id: r.session_id, vendor_data: r.vendor_data, status: r.status })));
    if (!page.next) return out;
  }
}

/** Sessions with a result first, then the rest; newest first within each. */
const DECIDED_STATUS = ["Approved", "Declined", "In Review"];
function bestSession(all: Listed[], wallet: string): Listed | undefined {
  const mine = all.filter((x) => x.vendor_data === wallet);
  return mine.find((x) => DECIDED_STATUS.includes(x.status)) ?? mine[0];
}

if (cmd === "didit-sweep") {
  const f = readTesters();
  const open = new Map(f.testers.filter((t) => !t.idCheck?.result).map((t) => [t.wallet, t]));
  const all = await listSessions("");
  let kept = 0;
  let removed = 0;
  for (const r of all) {
    /* A tester still waiting for a decision keeps one session: the one with a result if there
       is one, else the newest. Keeping simply the newest threw away an approved check that a
       reopened, empty session sat in front of (4 Oct 2026). */
    const t = r.vendor_data ? open.get(r.vendor_data) : undefined;
    const newest = t && bestSession(all, r.vendor_data!)?.session_id === r.session_id;
    if (newest) {
      kept++;
      continue;
    }
    await didit("DELETE", `/session/${r.session_id}/delete/`);
    removed++;
  }
  console.log(`\n✓ ${removed} session${removed === 1 ? "" : "s"} deleted at Didit, ${kept} kept for testers waiting for a decision`);
  console.log(`@@ ${JSON.stringify({ removed, kept })}`);
  process.exit(0);
}

if (cmd === "didit-link" || cmd === "didit-delete") {
  if (!walletArg) throw new Error("which wallet?");
  const f = readTesters();
  const t = testerOf(f, walletArg);
  if (cmd === "didit-link") {
    const s = await didit<{ session_id: string; url: string }>("POST", "/session/", { workflow_id: need("DIDIT_WORKFLOW_ID"), vendor_data: walletArg, language: "en" });
    if (!s?.session_id || !s.url) throw new Error("Didit did not return a session");
    t.idCheck = { ...t.idCheck, session: s.session_id };
    writeTesters(f);
    console.log(`\n✓ session ${s.session_id} for ${t.handle}`);
    console.log(`  Send this link to ${t.handle} privately; it works once, for this wallet:`);
    console.log(`  ${s.url}`);
    console.log(`@@ ${JSON.stringify({ url: s.url })}`);
  } else {
    const session = t.idCheck?.session;
    if (!session) throw new Error("no Didit session is kept for this tester");
    await didit("DELETE", `/session/${session}/delete/`);
    t.idCheck = { ...t.idCheck, session: undefined, deleted: true };
    writeTesters(f);
    console.log(`\n✓ session ${session} deleted at Didit`);
  }
  process.exit(0);
}

const issuer = await signer(ISSUER_FILE, cmd === "setup");
const payer = await signer(PAYER_FILE);
const [credential] = await deriveCredentialPda({ authority: issuer.address, name: CREDENTIAL_NAME });
const [schema] = await deriveSchemaPda({ credential, name: SCHEMA_NAME, version: SCHEMA_VERSION });

console.log(`\nNetwork     ${RPC_URL}`);
console.log(`Issuer      ${issuer.address}`);
console.log(`Credential  ${credential}`);
console.log(`Schema      ${schema}`);

if (cmd === "setup") {
  const ixs: Instruction[] = [];
  if (!(await fetchMaybeCredential(rpc, credential)).exists) {
    ixs.push(getCreateCredentialInstruction({ payer, credential, authority: issuer, name: CREDENTIAL_NAME, signers: [issuer.address] }));
  }
  if (!(await fetchMaybeSchema(rpc, schema)).exists) {
    ixs.push(getCreateSchemaInstruction({
      payer, authority: issuer, credential, schema, name: SCHEMA_NAME,
      description: "Sapling reward eligibility: work (planting, monitoring) and holding (purchase, staking). No personal data.",
      layout: Uint8Array.from(SCHEMA_LAYOUT), fieldNames: [...SCHEMA_FIELDS],
    }));
  }
  if (!ixs.length) console.log("\n✓ credential and schema already exist");
  else console.log(`\n✓ created (${ixs.length} account${ixs.length === 1 ? "" : "s"}): ${await run(payer, ixs)}`);
} else {
  if (!walletArg) throw new Error("which wallet?");
  const wallet = address(walletArg);
  const [attestation] = await deriveAttestationPda({ credential, schema, nonce: wallet });
  const existing = await fetchMaybeAttestation(rpc, attestation);
  const schemaAcc = await fetchSchema(rpc, schema);
  console.log(`Wallet      ${wallet}`);
  console.log(`Attestation ${attestation}`);

  const close = () => getCloseAttestationInstruction({ payer, authority: issuer, credential, attestation });

  if (cmd === "check") {
    if (!existing.exists) {
      console.log("\n  no attestation: this wallet has not been verified");
    } else {
      const d = deserializeAttestationData<{ work: boolean; holding: boolean; rules: number }>(schemaAcc.data, Uint8Array.from(existing.data.data));
      const view = { ...d, expiry: Number(existing.data.expiry), signer: existing.data.signer };
      const now = Math.floor(Date.now() / 1000);
      console.log(`\n  work rewards     ${mayReceive(view, "work", now, [issuer.address]) ? "yes" : "no"}`);
      console.log(`  holding rewards  ${mayReceive(view, "holding", now, [issuer.address]) ? "yes" : "no"}`);
      console.log(`  valid until      ${new Date(view.expiry * 1000).toISOString().slice(0, 10)}  (rules v${d.rules})`);
    }
  } else if (cmd === "revoke") {
    if (!existing.exists) console.log("\n  nothing to revoke");
    else console.log(`\n✓ revoked: ${await run(payer, [close()])}`);
  } else if (cmd === "attest" || cmd === "didit-attest") {
    const now = Math.floor(Date.now() / 1000);
    let e: Eligibility;
    let file: BetaFile | null = null;
    let tester: Tester | null = null;
    let fingerprint: string | undefined;
    let person: string | undefined;
    let leftovers: string[] = [];

    if (cmd === "attest") {
      const country = flag("country");
      const birth = flag("birth");
      if (!country || !birth) throw new Error("attest needs --country=XX and --birth=YYYY-MM-DD");
      e = decide({ country, birthDate: birth, screeningHit: process.argv.includes("--hit"), approvedAt: now });
    } else {
      file = readTesters();
      tester = testerOf(file, walletArg);
      /* Every session of this wallet, newest first. A tester who reopens the check makes a new,
         empty session; taking simply the newest read "not started" while a finished check sat
         behind it (4 Oct 2026). A session with a result wins; the newest of those. */
      const mine = (await listSessions(`&vendor_data=${encodeURIComponent(walletArg)}`)).filter((x) => x.vendor_data === walletArg);
      const DECIDED = ["Approved", "Declined", "In Review"];
      let session = mine.find((x) => DECIDED.includes(x.status))?.session_id ?? tester.idCheck?.session ?? mine[0]?.session_id;
      if (!session) throw new Error("no Didit session for this wallet: the tester has not started a check in the app (Community → Rewards), and no link was made");
      leftovers = mine.filter((x) => x.session_id !== session).map((x) => x.session_id);
      tester.idCheck = { ...tester.idCheck, session };
      const d = await didit<DiditDecision>("GET", `/session/${session}/decision/`);
      if (!d) throw new Error("Didit returned no decision");
      // Personal data in `d` stays in memory: only the outcome below is printed or kept.
      const o = reviewFromDidit(d, walletArg, now, need("DIDIT_SALT"));
      if (o.kind === "wait") {
        console.log(`\n  not decided yet: ${o.why}`);
        console.log(`@@ ${JSON.stringify({ wait: o.why })}`);
        process.exit(2);
      }
      if (o.kind === "declined") {
        e = { work: false, holding: false, rules: 0, expiry: 0, reasons: [o.why] };
      } else {
        const others = file.testers.filter((x) => x.wallet !== walletArg);
        const same = others.find((x) => x.idCheck?.fingerprint === o.fingerprint);
        if (same) throw new Error(`same identity document as ${same.handle}: one person, one wallet. Nothing was written; the session is kept for you to look at.`);
        // Another document, same name and birth date: most likely the same person, but not certainly — the operator decides.
        const alike = others.find((x) => x.idCheck?.person === o.person);
        if (alike && !process.argv.includes("--different-person"))
          throw new Error(`same name and date of birth as ${alike.handle}, on another document: probably one person with two wallets. Nothing was written. If you have checked they are two different people, run again with --different-person.`);
        fingerprint = o.fingerprint;
        person = o.person;
        console.log(`\n  countries seen  ${o.countries.join(", ")}`);
        e = decide(o.review);
      }
    }

    console.log(`\n  decision   work ${e.work ? "yes" : "no"} · holding ${e.holding ? "yes" : "no"}${e.reasons.length ? `  (${e.reasons.join("; ")})` : ""}`);
    /* Eligible for nothing: no attestation at all. A public "no, no" next to a
       wallet would tell anyone that its owner lives in a closed country or hit
       a screening list; with none, it looks exactly like an unverified wallet. */
    if (!e.work && !e.holding) {
      if (existing.exists) console.log(`✓ old attestation closed, none written: ${await run(payer, [close()])}`);
      else console.log("  none written: an ineligible wallet looks the same as an unverified one");
    } else {
      const data = serializeAttestationData(schemaAcc.data, { work: e.work, holding: e.holding, rules: e.rules });
      const create = getCreateAttestationInstruction({
        payer, authority: issuer, credential, schema, attestation, nonce: wallet, data, expiry: BigInt(e.expiry),
      });
      // One attestation per wallet: a renewal closes the old one in the same transaction.
      const sig = await run(payer, existing.exists ? [close(), create] : [create]);
      console.log(`✓ ${existing.exists ? "renewed" : "attested"} until ${new Date(e.expiry * 1000).toISOString().slice(0, 10)}: ${sig}`);
    }

    if (file && tester) {
      const result = e.work && e.holding ? "work+holding" : e.work ? "work" : "none";
      const session = tester.idCheck!.session!;
      tester.idCheck = { session, fingerprint, person, result, decided: today(), deleted: false };
      writeTesters(file);
      // Decided: nothing at Didit is needed any more. Deleted now, not "later".
      await didit("DELETE", `/session/${session}/delete/`);
      tester.idCheck = { fingerprint, person, result, decided: today(), deleted: true };
      writeTesters(file);
      console.log(`✓ session deleted at Didit (document, selfie and extracted data)`);
      // The empty sessions a reopened check left behind: nothing in them, but nothing to keep either.
      for (const id of leftovers) await didit("DELETE", `/session/${id}/delete/`);
      if (leftovers.length) console.log(`✓ ${leftovers.length} other session(s) of this wallet deleted at Didit`);
      console.log(`@@ ${JSON.stringify({ result })}`);
    }
  } else {
    throw new Error("command: setup | attest | check | revoke | didit-link | didit-attest | didit-delete | didit-sweep");
  }
}
