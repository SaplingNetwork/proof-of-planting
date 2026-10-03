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
  CREDENTIAL_NAME, decide, mayReceive, SCHEMA_FIELDS, SCHEMA_LAYOUT, SCHEMA_NAME, SCHEMA_VERSION,
} from "../src/eligibility.ts";

process.on("uncaughtException", (e: any) => {
  console.error(`\n✗ ${e?.message ?? e}`);
  process.exitCode = 1;
});

const RPC_URL = process.env.RPC_URL ?? "https://api.devnet.solana.com";
const WS_URL = process.env.WS_URL ?? RPC_URL.replace(/^http/, "ws");
if (/mainnet/i.test(RPC_URL) && process.env.MAINNET !== "1") {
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
  } else if (cmd === "attest") {
    const country = flag("country");
    const birth = flag("birth");
    if (!country || !birth) throw new Error("attest needs --country=XX and --birth=YYYY-MM-DD");
    const e = decide({ country, birthDate: birth, screeningHit: process.argv.includes("--hit"), approvedAt: Math.floor(Date.now() / 1000) });
    console.log(`\n  decision   work ${e.work ? "yes" : "no"} · holding ${e.holding ? "yes" : "no"}${e.reasons.length ? `  (${e.reasons.join("; ")})` : ""}`);
    /* Eligible for nothing: no attestation at all. A public "no, no" next to a
       wallet would tell anyone that its owner lives in a closed country or hit
       a screening list; with none, it looks exactly like an unverified wallet. */
    if (!e.work && !e.holding) {
      if (existing.exists) console.log(`✓ old attestation closed, none written: ${await run(payer, [close()])}`);
      else console.log("  none written: an ineligible wallet looks the same as an unverified one");
      process.exit(0);
    }
    const data = serializeAttestationData(schemaAcc.data, { work: e.work, holding: e.holding, rules: e.rules });
    const create = getCreateAttestationInstruction({
      payer, authority: issuer, credential, schema, attestation, nonce: wallet, data, expiry: BigInt(e.expiry),
    });
    // One attestation per wallet: a renewal closes the old one in the same transaction.
    const sig = await run(payer, existing.exists ? [close(), create] : [create]);
    console.log(`✓ ${existing.exists ? "renewed" : "attested"} until ${new Date(e.expiry * 1000).toISOString().slice(0, 10)}: ${sig}`);
  } else {
    throw new Error("command: setup | attest | check | revoke");
  }
}
