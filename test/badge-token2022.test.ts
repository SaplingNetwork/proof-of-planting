/**
 * Badges as non-transferable Token-2022 mints (src/badge-token2022.ts, docs/badges.md).
 *
 * The instruction bytes are checked twice: against the layout written out by
 * hand here, and, where @solana/spl-token is installed (it arrives with
 * @ardrive/turbo-sdk; it is not a dependency of this repository), against its
 * own builders. When it is missing those tests are skipped and say so.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { Keypair, PublicKey, SystemProgram, Transaction, type TransactionInstruction } from "@solana/web3.js";

import {
  BADGES, BADGE_MINT_SPACE, BADGE_SYMBOL, BadgeError, EXT, METADATA_INITIALIZE, METADATA_UPDATE_AUTHORITY,
  TOKEN_2022_PROGRAM_ID, ASSOCIATED_TOKEN_PROGRAM_ID,
  badge2022Document, badge2022OnChain, badgeAccountSize, badgeById, badgeMintAddress, badgeMintInstructions,
  badgeSeed, badgeTokenAccount, badgesEarned, badgesOwed, classifyBadgeAccount, evidencedTrees, metadataSpace,
  participants, type AccountRead, type BadgeMintPlan,
} from "../src/badge-token2022.ts";
import { TIERS } from "../src/badge.ts";
import { CAPTURE_SCHEMA, leadMessage, openPackage, appendCapture, sealPackage, signingMessage, type CaptureHeader, type CapturePackage, type Hasher } from "../src/capture.ts";
import { tally } from "../src/community.ts";
import { base58Encode } from "../src/ed25519.ts";
import { EVENTS_SCHEMA, parseEvents } from "../src/events.ts";

const SITE = "https://sapling.network";
const ISSUER = Keypair.generate().publicKey.toBase58();
const WALLET = Keypair.generate().publicKey.toBase58();
const OTHER = Keypair.generate().publicKey.toBase58();
const ids = (bs: { id: string }[]) => bs.map((b) => b.id);

const spl: any = await import("@solana/spl-token").catch(() => null);
const splMeta: any = await import("@solana/spl-token-metadata").catch(() => null);
const oracle = spl && splMeta ? {} : { skip: "@solana/spl-token is not installed here, so the bytes are checked only against the hand-written layout" };

// ------------------------------------------------------------------ badges

test("the funded badges are badge.ts's tiers, so the two paths share thresholds", () => {
  const funded = BADGES.filter((b) => b.kind === "funded");
  assert.deepEqual(funded.map((b) => [b.id, b.trees, b.name]), TIERS.map((t) => [t.id, t.trees, `Sapling ${t.name}`]));
  assert.equal(badgeById("planter").kind, "planted");
  assert.equal(new Set(BADGES.map((b) => b.id)).size, BADGES.length, "badge ids are hashed into addresses and must be unique");
  assert.throws(() => badgeById("grove"), BadgeError);
});

// ------------------------------------------------------------- eligibility

test("evidenced trees: funded and issued to them, the smaller decides", () => {
  assert.equal(evidencedTrees(1000, 40), 40);
  assert.equal(evidencedTrees(40, 1000), 40);
  assert.equal(evidencedTrees(0, 0), 0);
});

test("a count that could not be read is an error, never zero", () => {
  for (const bad of [NaN, -1, 1.5, Infinity, undefined, null, "10"]) {
    assert.throws(() => evidencedTrees(bad as number, 10), BadgeError, `funded ${String(bad)}`);
    assert.throws(() => evidencedTrees(10, bad as number), BadgeError, `minted ${String(bad)}`);
    assert.throws(() => badgesEarned({ trees: bad as number, planted: false }), BadgeError);
  }
  assert.throws(() => badgesEarned({ trees: 10 } as never), BadgeError, "planted must be read, not assumed false");
});

test("thresholds are inclusive and milestones accumulate; planting is its own badge", () => {
  assert.deepEqual(ids(badgesEarned({ trees: 9, planted: false })), []);
  assert.deepEqual(ids(badgesEarned({ trees: 10, planted: false })), ["copse"]);
  assert.deepEqual(ids(badgesEarned({ trees: 1000, planted: true })), ["copse", "woodland", "forest", "planter"]);
  assert.deepEqual(ids(badgesEarned({ trees: 0, planted: true })), ["planter"]);
});

test("owed is earned minus issued: a second run owes nothing, a skipped tier is still owed", () => {
  const e = { trees: 1000, planted: true };
  const first = badgesOwed(e, new Set());
  assert.equal(first.length, 4);
  assert.deepEqual(badgesOwed(e, new Set(ids(first))), []);
  assert.deepEqual(ids(badgesOwed(e, new Set(["forest"]))), ["copse", "woodland", "planter"]);
  assert.throws(() => badgesOwed(e, new Set(["grove"])), BadgeError, "an issued id we do not know is a mistake, not a no-op");
});

// ------------------------------------------------------- participation

const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");
const bytes = (s: string) => new TextEncoder().encode(s);
function person() {
  const { publicKey, privateKey } = generateKeyPairSync("ed25519");
  const raw = new Uint8Array(publicKey.export({ format: "der", type: "spki" }).subarray(-32));
  return { address: base58Encode(raw), sign: (m: string) => base58Encode(new Uint8Array(sign(null, bytes(m), privateKey))) };
}
const ana = person(), ben = person(), cem = person(), lead = person(), senior = person();
const EVENTS = parseEvents({
  schema: EVENTS_SCHEMA,
  roles: { senior: [senior.address], elder: [] },
  events: [
    { id: "EVT-NOV", name: "November", species: "Pinus brutia", mode: "tree", opens: "2026-11-01T00:00:00Z", closes: "2026-12-31T00:00:00Z", requires: "lead", leads: [lead.address] },
    { id: "EVT-TEST", name: "Rehearsal", species: "Pinus brutia", mode: "tree", opens: "2026-11-01T00:00:00Z", closes: "2026-12-31T00:00:00Z", requires: "lead", leads: [lead.address], test: true },
    { id: "EVT-TASK", name: "Task", species: "Pinus brutia", mode: "tree", opens: "2026-11-01T00:00:00Z", closes: "2026-12-31T00:00:00Z", requires: "senior", leads: [] },
  ],
});
let n = 0;
async function session(by: ReturnType<typeof person>, o: { event?: string; signedOffBy?: ReturnType<typeof person> | null; unsigned?: boolean } = {}): Promise<CapturePackage> {
  const header: CaptureHeader = {
    schema: CAPTURE_SCHEMA, sessionId: `badge-${++n}`, createdAt: "2026-11-11T08:00:00.000Z", mode: "tree", species: "Pinus brutia", site: "November",
    device: { os: "android", osVersion: "15", app: "0.1.0" }, capturer: { wallet: by.address }, event: { id: o.event ?? "EVT-NOV" },
  };
  let pkg = await openPackage(header, hash);
  const a = bytes(header.sessionId);
  pkg = await appendCapture(pkg, { photo: { file: "p1.jpg", sha256: await hash(a), bytes: a.length }, capturedAt: "2026-11-11T08:00:00.000Z", fix: null, tree: 1 }, hash);
  pkg = await sealPackage(pkg, { closedAt: "2026-11-11T09:00:00.000Z", track: [] }, hash);
  if (o.unsigned) return pkg;
  const m = signingMessage(pkg);
  pkg = { ...pkg, signature: { wallet: by.address, message: m, signature: by.sign(m) } };
  const so = o.signedOffBy === undefined ? lead : o.signedOffBy;
  if (!so) return pkg;
  const lm = leadMessage(pkg);
  return { ...pkg, lead: { wallet: so.address, message: lm, signature: so.sign(lm) } };
}

test("participants: an accepted session at a real event earns the planter badge; nothing else does", async () => {
  const packages = [
    await session(ana),                                        // signed off by a lead: counts
    await session(senior, { event: "EVT-TASK", signedOffBy: null }), // elected member at a Senior task: counts
    await session(ben, { event: "EVT-TEST" }),                 // test event: plants nothing
    await session(ben, { signedOffBy: null }),                 // no lead sign-off
    await session(cem, { signedOffBy: ana }),                  // signed off by someone who is not a lead
    await session(cem, { unsigned: true }),                    // not signed by the capturer
    await session(cem, { event: "EVT-TASK", signedOffBy: null }), // not a Senior member
  ];
  const got = await participants(packages, EVENTS, hash);
  assert.deepEqual([...got].sort(), [ana.address, senior.address].sort());
  assert.ok(!got.has(lead.address), "signing someone else off is not planting");
});

test("participants and the leaderboard apply the same rule", async () => {
  const packages = [await session(ana), await session(ben, { event: "EVT-TEST" }), await session(cem, { signedOffBy: null }), await session(senior, { event: "EVT-TASK", signedOffBy: null })];
  const fromTally = (await tally(packages, EVENTS, "2026-11", hash)).filter((r) => r.sessions > 0).map((r) => r.wallet).sort();
  assert.deepEqual([...(await participants(packages, EVENTS, hash))].sort(), fromTally);
});

// -------------------------------------------------------- derived address

test("the seed is 32 characters, fixed for a wallet and badge, and different for any other", () => {
  const s = badgeSeed("forest", WALLET);
  assert.match(s, /^[0-9a-f]{32}$/);
  assert.equal(badgeSeed("forest", WALLET), s);
  assert.notEqual(badgeSeed("forest", OTHER), s, "two wallets must not share a badge address");
  assert.notEqual(badgeSeed("woodland", WALLET), s, "two badges must not share an address");
  assert.throws(() => badgeSeed("grove", WALLET), BadgeError);
  assert.throws(() => badgeSeed("forest", "not-a-wallet"), BadgeError);
});

test("the mint address is Solana's createWithSeed, and depends on the issuer", async () => {
  for (const b of BADGES) {
    const want = await PublicKey.createWithSeed(new PublicKey(ISSUER), badgeSeed(b.id, WALLET), TOKEN_2022_PROGRAM_ID);
    assert.equal(badgeMintAddress(ISSUER, b.id, WALLET).toBase58(), want.toBase58());
  }
  assert.notEqual(badgeMintAddress(OTHER, "forest", WALLET).toBase58(), badgeMintAddress(ISSUER, "forest", WALLET).toBase58());
});

// -------------------------------------------------------- account states

/** A badge mint as Token-2022 lays it out, with knobs for each way it could be wrong. */
function mintBytes(o: { mintAuthority?: boolean; freeze?: boolean; supply?: bigint; decimals?: number; initialized?: boolean; exts?: number[] } = {}): Uint8Array {
  const exts = o.exts ?? [EXT.NonTransferable, EXT.MetadataPointer, EXT.TokenMetadata];
  const len = (t: number) => (t === EXT.NonTransferable ? 0 : t === EXT.MetadataPointer ? 64 : t === EXT.MintCloseAuthority ? 32 : 100);
  const d = new Uint8Array(166 + exts.reduce((a, t) => a + 4 + len(t), 0));
  const v = new DataView(d.buffer);
  if (o.mintAuthority) { v.setUint32(0, 1, true); d.set(new PublicKey(ISSUER).toBytes(), 4); }
  v.setBigUint64(36, o.supply ?? 1n, true);
  d[44] = o.decimals ?? 0;
  d[45] = o.initialized === false ? 0 : 1;
  if (o.freeze) { v.setUint32(46, 1, true); d.set(new PublicKey(ISSUER).toBytes(), 50); }
  d[165] = 1;
  let off = 166;
  for (const t of exts) { v.setUint16(off, t, true); v.setUint16(off + 2, len(t), true); off += 4 + len(t); }
  return d;
}
const T22 = TOKEN_2022_PROGRAM_ID.toBase58();
const acct = (data: Uint8Array, owner = T22, lamports = 5_000_000): AccountRead => ({ owner, lamports, data });
const ADDR = "BadgeAddr";

test("an address nobody has touched, or one pre-funded by a stranger, is unissued", () => {
  assert.deepEqual(classifyBadgeAccount(ADDR, null), { state: "unissued", lamports: 0 });
  assert.deepEqual(classifyBadgeAccount(ADDR, acct(new Uint8Array(0), SystemProgram.programId.toBase58(), 1)), { state: "unissued", lamports: 1 });
});

test("a badge that exists is issued, and stays issued after its holder burns it", () => {
  assert.deepEqual(classifyBadgeAccount(ADDR, acct(mintBytes())), { state: "issued", supply: 1n });
  assert.deepEqual(classifyBadgeAccount(ADDR, acct(mintBytes({ supply: 0n }))), { state: "issued", supply: 0n });
});

test("anything at our address that is not exactly a badge stops the run", () => {
  const bad: [string, AccountRead][] = [
    ["system account with data", acct(new Uint8Array(10), SystemProgram.programId.toBase58())],
    ["another program's account", acct(mintBytes(), "TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA")],
    ["a mint without extensions", acct(new Uint8Array(82))],
    ["an uninitialised mint", acct(mintBytes({ initialized: false }))],
    ["a mint authority still set", acct(mintBytes({ mintAuthority: true }))],
    ["a freeze authority", acct(mintBytes({ freeze: true }))],
    ["decimals", acct(mintBytes({ decimals: 6 }))],
    ["a supply above one", acct(mintBytes({ supply: 2n }))],
    ["no NonTransferable", acct(mintBytes({ exts: [EXT.MetadataPointer, EXT.TokenMetadata] }))],
    ["a close authority", acct(mintBytes({ exts: [EXT.NonTransferable, EXT.MetadataPointer, EXT.TokenMetadata, EXT.MintCloseAuthority] }))],
    ["unreadable lamports", { owner: T22, lamports: NaN, data: mintBytes() }],
  ];
  for (const [why, a] of bad) assert.throws(() => classifyBadgeAccount(ADDR, a), BadgeError, why);
});

// ---------------------------------------------------------- instructions

const META = badge2022OnChain("forest", SITE);
const plan = (o: Partial<BadgeMintPlan> = {}): BadgeMintPlan => ({
  issuer: ISSUER, wallet: WALLET, badgeId: "forest", metadata: META,
  rentExemptLamports: 4_000_000, existingLamports: 0, ...o,
});
const T22ixs = (ixs: TransactionInstruction[]) => ixs.filter((i) => i.programId.equals(TOKEN_2022_PROGRAM_ID));
const tagIndex = (ixs: TransactionInstruction[], tag: number) => ixs.findIndex((i) => i.programId.equals(TOKEN_2022_PROGRAM_ID) && i.data[0] === tag);
const systemTag = (i: TransactionInstruction) => i.data.readUInt32LE(0);

test("the mint is made from the derived address, never a fresh keypair, and never with createAccount", () => {
  const ixs = badgeMintInstructions(plan());
  const mint = badgeMintAddress(ISSUER, "forest", WALLET);
  for (const i of ixs) for (const k of i.keys) if (k.pubkey.equals(mint)) assert.equal(k.isSigner, false, "the mint must not sign: a signing mint is a random one");
  const sys = ixs.filter((i) => i.programId.equals(SystemProgram.programId)).map(systemTag);
  assert.deepEqual(sys, [2, 9, 10], "transfer, allocateWithSeed, assignWithSeed");
  assert.ok(!sys.includes(0) && !sys.includes(3), "createAccount refuses a pre-funded address, so one lamport could block a badge");
  const alloc = ixs.find((i) => i.programId.equals(SystemProgram.programId) && systemTag(i) === 9)!;
  assert.ok(alloc.keys[0].pubkey.equals(mint));
  assert.equal(Number(alloc.data.readBigUInt64LE(4 + 32 + 8 + 32)), BADGE_MINT_SPACE);
});

test("the lamports sent are what the address still lacks", () => {
  const transfer = (ixs: TransactionInstruction[]) => ixs.find((i) => i.programId.equals(SystemProgram.programId) && systemTag(i) === 2);
  assert.equal(Number(transfer(badgeMintInstructions(plan()))!.data.readBigUInt64LE(4)), 4_000_000);
  assert.equal(Number(transfer(badgeMintInstructions(plan({ existingLamports: 1 })))!.data.readBigUInt64LE(4)), 3_999_999);
  assert.equal(transfer(badgeMintInstructions(plan({ existingLamports: 4_000_000 }))), undefined);
});

test("the badge cannot move: NonTransferable is initialised, before the mint itself", () => {
  const ixs = badgeMintInstructions(plan());
  const nt = tagIndex(ixs, 32), init = tagIndex(ixs, 20);
  assert.ok(nt >= 0, "no NonTransferable extension");
  assert.ok(nt < init, "extensions must be initialised before InitializeMint2");
});

test("decimals 0, no freeze authority, and the metadata pointer is fixed to the mint", () => {
  const ixs = badgeMintInstructions(plan());
  const mint = badgeMintAddress(ISSUER, "forest", WALLET);
  const init = ixs[tagIndex(ixs, 20)].data;
  assert.equal(init[1], 0, "decimals");
  assert.ok(new PublicKey(init.subarray(2, 34)).equals(new PublicKey(ISSUER)), "mint authority is the issuer until it is revoked");
  assert.equal(init[34], 0, "freeze authority None");
  const ptr = ixs[tagIndex(ixs, 39)].data;
  assert.equal(ptr[1], 0);
  assert.ok(ptr.subarray(2, 34).every((b) => b === 0), "pointer authority None: nobody can repoint the metadata");
  assert.ok(new PublicKey(ptr.subarray(34, 66)).equals(mint));
});

test("exactly one token, to the wallet's own token account, and then the mint authority is gone", () => {
  const ixs = badgeMintInstructions(plan());
  const mint = badgeMintAddress(ISSUER, "forest", WALLET);
  const ata = badgeTokenAccount(WALLET, mint);
  const mintTo = ixs[tagIndex(ixs, 7)];
  assert.equal(mintTo.data.readBigUInt64LE(1), 1n);
  assert.ok(mintTo.keys[1].pubkey.equals(ata));
  const create = ixs.find((i) => i.programId.equals(ASSOCIATED_TOKEN_PROGRAM_ID))!;
  assert.deepEqual([...create.data], [1], "CreateIdempotent");
  assert.ok(create.keys[2].pubkey.equals(new PublicKey(WALLET)));
  const revoke = tagIndex(ixs, 6);
  assert.ok(revoke > tagIndex(ixs, 7), "revoke after minting");
  assert.deepEqual([...ixs[revoke].data], [6, 0, 0], "SetAuthority MintTokens → None");
  assert.equal(revoke, ixs.length - 1);
});

test("TokenMetadata carries the badge's name, symbol and uri; locking it is opt-in and last", () => {
  const ixs = badgeMintInstructions(plan());
  const meta = T22ixs(ixs).find((i) => METADATA_INITIALIZE.every((b, k) => i.data[k] === b))!;
  const text = meta.data.subarray(8).toString("utf8");
  for (const s of [META.name, BADGE_SYMBOL, META.uri]) assert.ok(text.includes(s));
  assert.ok(!T22ixs(ixs).some((i) => METADATA_UPDATE_AUTHORITY.every((b, k) => i.data[k] === b)));
  const locked = badgeMintInstructions(plan({ lockMetadata: true }));
  const last = locked[locked.length - 1];
  assert.ok(METADATA_UPDATE_AUTHORITY.every((b, k) => last.data[k] === b));
  assert.ok(last.data.subarray(8).every((b) => b === 0), "new update authority None");
});

test("a plan that does not add up is refused", () => {
  assert.throws(() => badgeMintInstructions(plan({ metadata: { ...META, name: "Sapling Grove" } })), BadgeError);
  assert.throws(() => badgeMintInstructions(plan({ metadata: badge2022OnChain("woodland", SITE) })), BadgeError, "metadata of another badge");
  assert.throws(() => badgeMintInstructions(plan({ metadata: { ...META, uri: "http://sapling.network/x.json" } })), BadgeError);
  assert.throws(() => badgeMintInstructions(plan({ rentExemptLamports: 0 })), BadgeError);
  assert.throws(() => badgeMintInstructions(plan({ rentExemptLamports: NaN })), BadgeError);
  assert.throws(() => badgeMintInstructions(plan({ existingLamports: -1 })), BadgeError);
  assert.throws(() => badgeMintInstructions(plan({ badgeId: "grove" })), BadgeError);
});

test("one badge fits in one legacy transaction, so it lands whole or not at all", () => {
  for (const b of BADGES) {
    const tx = new Transaction({ feePayer: new PublicKey(ISSUER), recentBlockhash: Keypair.generate().publicKey.toBase58() });
    tx.add(...badgeMintInstructions(plan({ badgeId: b.id, metadata: badge2022OnChain(b.id, SITE), lockMetadata: true })));
    const size = tx.serializeMessage().length + 1 + 64;
    assert.ok(size <= 1232, `${b.id}: ${size} bytes`);
    assert.equal(tx.compileMessage().header.numRequiredSignatures, 1, "only the issuer signs");
  }
});

test("the metadata discriminators are the interface's own hashes", () => {
  const d = (s: string) => [...createHash("sha256").update(`spl_token_metadata_interface:${s}`).digest().subarray(0, 8)];
  assert.deepEqual([...METADATA_INITIALIZE], d("initialize_account"));
  assert.deepEqual([...METADATA_UPDATE_AUTHORITY], d("update_the_authority"));
});

// ------------------------------------------------- against spl-token itself

test("oracle: the space and every instruction match @solana/spl-token's builders", oracle, () => {
  const issuer = new PublicKey(ISSUER), wallet = new PublicKey(WALLET);
  const mint = badgeMintAddress(ISSUER, "forest", WALLET);
  const ata = badgeTokenAccount(WALLET, mint);
  const P = TOKEN_2022_PROGRAM_ID;
  assert.equal(spl.getMintLen([spl.ExtensionType.NonTransferable, spl.ExtensionType.MetadataPointer]), BADGE_MINT_SPACE);
  assert.ok(spl.getAssociatedTokenAddressSync(mint, wallet, true, P).equals(ata));
  const packed = splMeta.pack({ updateAuthority: issuer, mint, name: META.name, symbol: META.symbol, uri: META.uri, additionalMetadata: [] });
  assert.equal(metadataSpace(META), packed.length + 4);
  assert.equal(badgeAccountSize(META), BADGE_MINT_SPACE + packed.length + 4);

  const want = [
    spl.createInitializeNonTransferableMintInstruction(mint, P),
    spl.createInitializeMetadataPointerInstruction(mint, null, mint, P),
    spl.createInitializeMint2Instruction(mint, 0, issuer, null, P),
    splMeta.createInitializeInstruction({ programId: P, metadata: mint, updateAuthority: issuer, mint, mintAuthority: issuer, name: META.name, symbol: META.symbol, uri: META.uri }),
    spl.createAssociatedTokenAccountIdempotentInstruction(issuer, ata, wallet, mint, P),
    spl.createMintToInstruction(mint, ata, issuer, 1, [], P),
    spl.createSetAuthorityInstruction(mint, issuer, spl.AuthorityType.MintTokens, null, [], P),
    splMeta.createUpdateAuthorityInstruction({ programId: P, metadata: mint, oldAuthority: issuer, newAuthority: null }),
  ];
  const got = badgeMintInstructions(plan({ lockMetadata: true })).slice(3);
  assert.equal(got.length, want.length);
  const norm = (i: TransactionInstruction) => ({
    program: i.programId.toBase58(), data: Buffer.from(i.data).toString("hex"),
    keys: i.keys.map((k) => `${k.pubkey.toBase58()}:${k.isSigner ? "s" : ""}${k.isWritable ? "w" : ""}`),
  });
  got.forEach((g, k) => assert.deepEqual(norm(g), norm(want[k]), `instruction ${k + 3}`));
});

test("oracle: the badge layout classify reads is the one spl-token unpacks", oracle, () => {
  const mint = badgeMintAddress(ISSUER, "forest", WALLET);
  const info = { owner: TOKEN_2022_PROGRAM_ID, lamports: 1, data: Buffer.from(mintBytes()), executable: false };
  const m = spl.unpackMint(mint, info, TOKEN_2022_PROGRAM_ID);
  assert.equal(m.supply, 1n);
  assert.equal(m.decimals, 0);
  assert.equal(m.mintAuthority, null);
  assert.equal(m.freezeAuthority, null);
  assert.deepEqual(spl.getExtensionTypes(m.tlvData).sort((a: number, b: number) => a - b), [EXT.NonTransferable, EXT.MetadataPointer, EXT.TokenMetadata]);
});

// --------------------------------------------------------- what it says

test("a badge document says it has no value, no claim, and cannot move", () => {
  for (const b of BADGES) {
    const d = badge2022Document(b.id, SITE);
    assert.equal(d.name, b.name);
    assert.match(d.description, /no monetary value/);
    assert.match(d.description, /not a carbon credit/);
    assert.match(d.description, /cannot be transferred/);
    assert.doesNotMatch(d.description, /old.?growth|mature|ancient|habitat|ecosystem|reward|invest|profit/i);
    assert.equal(d.attributes.find((a) => a.trait_type === "Transferable")?.value, "No");
    assert.match(badge2022OnChain(b.id, SITE).uri, new RegExp(`/badges/t22/${b.id}\\.json$`));
  }
  assert.doesNotMatch(badge2022Document("forest", SITE).description, /holds/, "the new path counts what was issued, not what is held");
});
