/**
 * Badges as non-transferable Token-2022 mints (Phase 2, roadmap item #2).
 *
 * The design is written up in docs/badges.md; this file is its pure core. It
 * touches no network: the caller reads the chain and hands the answers in, and
 * gets back what is owed and the exact instructions to mint it.
 *
 * WHAT A BADGE IS HERE
 * --------------------
 * One Token-2022 mint per badge per wallet, with decimals 0 and a supply of
 * exactly one. The mint carries:
 *   - NonTransferable: the token can be burned by its holder but never moved;
 *   - MetadataPointer → the mint itself, and TokenMetadata (name, symbol, uri);
 *   - no freeze authority, and no close authority, so the mint can never be
 *     closed and its address never reused;
 * and the mint authority is set to None in the same transaction that mints the
 * one token, so nobody — including us — can mint a second.
 *
 * "ALREADY ISSUED" IS AN ADDRESS, NOT A NOTE
 * ------------------------------------------
 * The mint's address is derived, not random:
 *
 *     address = createWithSeed(issuer, seed(badge, wallet), Token-2022)
 *
 * so "has this wallet been issued this badge?" is one account read, and a
 * second issuing transaction fails on-chain because the account is already
 * allocated. The guard does not depend on an index being current, on a local
 * record, or on the wallet still holding the badge: a badge the holder burned
 * was still issued, and is not issued again (the same rule as K1 for
 * certificates: count what was given, not what is held).
 *
 * The account is made with transfer + allocateWithSeed + assignWithSeed rather
 * than createAccountWithSeed. createAccount refuses an address that already has
 * lamports, so anyone could block a badge forever by sending one lamport to its
 * derived address; allocate accepts a pre-funded empty account but still
 * refuses one that already holds data, so the double-issue guard is unchanged.
 *
 * A COUNT THAT CANNOT BE READ IS AN ERROR
 * ---------------------------------------
 * Unlike qualifyingTrees() in badge.ts, nothing here turns odd input into 0.
 * An unreadable count, an account in a state this file does not recognise, or
 * an unknown badge id throws BadgeError, and the run stops.
 */
import { createHash } from "node:crypto";
import { PublicKey, SystemProgram, TransactionInstruction } from "@solana/web3.js";

import { TIERS } from "./badge.ts";
import { authorize, type EventsFile } from "./events.ts";
import type { CapturePackage, Hasher } from "./capture.ts";

export class BadgeError extends Error {}

export const TOKEN_2022_PROGRAM_ID = new PublicKey("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
export const ASSOCIATED_TOKEN_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");
const SYSTEM_PROGRAM = SystemProgram.programId.toBase58();

// ------------------------------------------------------------------ badges

export interface BadgeDef {
  /** Permanent: it is hashed into the badge's mint address. Never rename one. */
  id: string;
  /** On-chain name, e.g. "Sapling Forest". */
  name: string;
  kind: "funded" | "planted";
  /** For "funded": trees needed, inclusive. */
  trees?: number;
}

export const BADGE_SYMBOL = "SAPB";

/**
 * The funded-tree tiers are badge.ts's, so the two paths cannot disagree on a
 * threshold. "planter" is for joining a witnessed planting through the field app.
 */
export const BADGES: readonly BadgeDef[] = [
  ...TIERS.map((t) => ({ id: t.id, name: `Sapling ${t.name}`, kind: "funded" as const, trees: t.trees })),
  { id: "planter", name: "Sapling Planter", kind: "planted" },
];

export function badgeById(id: string): BadgeDef {
  const b = BADGES.find((x) => x.id === id);
  if (!b) throw new BadgeError(`unknown badge "${id}"`);
  return b;
}

// ------------------------------------------------------------- eligibility

function count(what: string, v: unknown): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) {
    throw new BadgeError(`${what} is ${String(v)}: a count that could not be read is not zero`);
  }
  return v;
}

/**
 * Trees that count towards a funded tier: paid for on-chain *and* issued as
 * certificates to this wallet by our trees (src/mint-history.ts). Not "held":
 * the badge states what was funded and evidenced, which stays true after a
 * certificate is given away, and the badge itself cannot move.
 */
export function evidencedTrees(funded: number, minted: number): number {
  return Math.min(count("funded trees", funded), count("certificates minted", minted));
}

export interface Eligibility {
  /** evidencedTrees(funded, minted) */
  trees: number;
  /** Has at least one accepted session at a real planting event (participants()). */
  planted: boolean;
}

/** Every badge these facts earn, in BADGES order. Milestones accumulate. */
export function badgesEarned(e: Eligibility): BadgeDef[] {
  const trees = count("evidenced trees", e?.trees);
  if (typeof e.planted !== "boolean") throw new BadgeError(`planted is ${String(e.planted)}: it must be read, not assumed`);
  return BADGES.filter((b) => (b.kind === "funded" ? trees >= b.trees! : e.planted));
}

/**
 * What to mint: earned minus already issued. `issued` comes from the chain
 * (classifyBadgeAccount on each derived address), never from a record of past runs.
 */
export function badgesOwed(e: Eligibility, issued: ReadonlySet<string>): BadgeDef[] {
  for (const id of issued) badgeById(id);
  return badgesEarned(e).filter((b) => !issued.has(b.id));
}

/**
 * Wallets that recorded at least one accepted session at a real planting event.
 *
 * The rule is the leaderboard's (community.ts, tally), so the two never
 * disagree: the package is sealed and signed, the event rule accepts it
 * (authorize: a lead's sign-off at a lead event, or an elected member at a
 * Senior task), and the event is not a test event. As with tally, the caller
 * has already run verifyPackage on each package (chain, photos, signatures).
 */
export async function participants(packages: readonly CapturePackage[], file: EventsFile, hash: Hasher): Promise<Set<string>> {
  const out = new Set<string>();
  for (const pkg of packages) {
    if (!pkg.seal || !pkg.signature) continue;
    if ((await authorize(file, pkg, hash)).length) continue;
    if (file.events.find((e) => e.id === pkg.header.event?.id)?.test) continue;
    out.add(pkg.signature.wallet);
  }
  return out;
}

// -------------------------------------------------------- derived address

const SEED_DOMAIN = "sapling-badge/v1";

function pubkey(what: string, v: string): PublicKey {
  try {
    return new PublicKey(v);
  } catch {
    throw new BadgeError(`${what} is not a Solana address: ${String(v).slice(0, 12)}`);
  }
}

/**
 * The createWithSeed seed: 32 hex characters (128 bits) of
 * sha256("sapling-badge/v1|<badge>|<wallet>"). A wallet address is too long to
 * be a seed itself (the limit is 32 bytes), so it is hashed in, with the badge.
 */
export function badgeSeed(badgeId: string, wallet: string): string {
  badgeById(badgeId);
  const w = pubkey("wallet", wallet).toBase58();
  return createHash("sha256").update(`${SEED_DOMAIN}|${badgeId}|${w}`).digest("hex").slice(0, 32);
}

/** sha256(issuer ‖ seed ‖ Token-2022): Solana's createWithSeed, computed synchronously. */
export function badgeMintAddress(issuer: string, badgeId: string, wallet: string): PublicKey {
  const base = pubkey("issuer", issuer);
  const seed = badgeSeed(badgeId, wallet);
  return new PublicKey(createHash("sha256")
    .update(base.toBuffer()).update(Buffer.from(seed, "utf8")).update(TOKEN_2022_PROGRAM_ID.toBuffer())
    .digest());
}

export function badgeTokenAccount(wallet: string, mint: PublicKey): PublicKey {
  return PublicKey.findProgramAddressSync(
    [pubkey("wallet", wallet).toBuffer(), TOKEN_2022_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ASSOCIATED_TOKEN_PROGRAM_ID,
  )[0];
}

// ------------------------------------------------------- account layout

/** Token-2022 extension type numbers this file uses or refuses. */
export const EXT = { MintCloseAuthority: 3, NonTransferable: 9, MetadataPointer: 18, TokenMetadata: 19 } as const;

/** The extensions a badge mint has, and no others. */
const BADGE_EXTENSIONS = [EXT.NonTransferable, EXT.MetadataPointer, EXT.TokenMetadata];

/**
 * Bytes allocated before InitializeMint2: the 82-byte mint padded to 165, one
 * account-type byte, then TLV entries NonTransferable (4 + 0) and
 * MetadataPointer (4 + 64). TokenMetadata is added later by the program itself,
 * which grows the account; the lamports for that are paid up front.
 */
export const BADGE_MINT_SPACE = 165 + 1 + 4 + 4 + 64;

export interface OnChainMetadata { name: string; symbol: string; uri: string }

const utf8 = (s: string) => Buffer.from(s, "utf8");

/** The TokenMetadata TLV entry: header, update authority, mint, three strings, an empty additional list. */
export function metadataSpace(m: OnChainMetadata): number {
  return 4 + 32 + 32 + 4 + utf8(m.name).length + 4 + utf8(m.symbol).length + 4 + utf8(m.uri).length + 4;
}

/** The account's final size, which its lamports must be rent-exempt for. */
export function badgeAccountSize(m: OnChainMetadata): number {
  return BADGE_MINT_SPACE + metadataSpace(m);
}

export interface AccountRead {
  /** Owner program, base58. */
  owner: string;
  lamports: number;
  data: Uint8Array;
}

export type BadgeAccountState =
  | { state: "unissued"; lamports: number }
  | { state: "issued"; supply: bigint };

const u32 = (d: Uint8Array, o: number) => new DataView(d.buffer, d.byteOffset).getUint32(o, true);
const u16 = (d: Uint8Array, o: number) => new DataView(d.buffer, d.byteOffset).getUint16(o, true);
const u64 = (d: Uint8Array, o: number) => new DataView(d.buffer, d.byteOffset).getBigUint64(o, true);

/**
 * What a derived badge address holds. `null` means the node answered that the
 * account does not exist; a failed read must throw before it gets here.
 *
 * Only the issuer can allocate an address derived from its key, so anything
 * owned by Token-2022 at one was made by us. It must still look exactly like a
 * badge, or the run stops: an account we do not recognise at our own address
 * means something went wrong that a human should look at.
 */
export function classifyBadgeAccount(address: string, account: AccountRead | null): BadgeAccountState {
  if (account === null) return { state: "unissued", lamports: 0 };
  const lamports = count(`lamports at ${address}`, account.lamports);
  if (account.owner === SYSTEM_PROGRAM) {
    if (account.data.length !== 0) throw new BadgeError(`${address} is a system account with data; a badge cannot be allocated there`);
    // Pre-funded (perhaps by someone else): still unissued, and allocate accepts it.
    return { state: "unissued", lamports };
  }
  if (account.owner !== TOKEN_2022_PROGRAM_ID.toBase58()) {
    throw new BadgeError(`${address} is owned by ${account.owner}, not Token-2022: it is not a badge`);
  }
  const d = account.data;
  if (d.length < BADGE_MINT_SPACE || d[165] !== 1) throw new BadgeError(`${address} is a Token-2022 account but not a mint with extensions`);
  if (d[45] !== 1) throw new BadgeError(`${address} is an uninitialised mint`);
  if (u32(d, 0) !== 0) throw new BadgeError(`${address} still has a mint authority: a badge's is revoked when its one token is minted`);
  if (u32(d, 46) !== 0) throw new BadgeError(`${address} has a freeze authority; a badge has none`);
  if (d[44] !== 0) throw new BadgeError(`${address} has ${d[44]} decimals; a badge has 0`);
  const supply = u64(d, 36);
  if (supply > 1n) throw new BadgeError(`${address} has a supply of ${supply}; a badge has one (or none, once burned)`);

  const types: number[] = [];
  for (let o = 166; o + 4 <= d.length;) {
    const type = u16(d, o);
    const len = u16(d, o + 2);
    if (type === 0) break;
    if (o + 4 + len > d.length) throw new BadgeError(`${address}: extension ${type} runs past the end of the account`);
    types.push(type);
    o += 4 + len;
  }
  const want = [...BADGE_EXTENSIONS].sort((a, b) => a - b).join(",");
  const got = [...types].sort((a, b) => a - b).join(",");
  if (got !== want) throw new BadgeError(`${address} has extensions [${got}], a badge has exactly [${want}]`);
  return { state: "issued", supply };
}

// ---------------------------------------------------------- instructions

/** spl-token-metadata-interface discriminators: sha256("spl_token_metadata_interface:<name>")[0..8]. */
export const METADATA_INITIALIZE = Uint8Array.from([210, 225, 30, 162, 88, 184, 77, 141]);
export const METADATA_UPDATE_AUTHORITY = Uint8Array.from([215, 228, 166, 228, 84, 100, 86, 123]);

function borshString(s: string): Buffer {
  const b = utf8(s);
  const len = Buffer.alloc(4);
  len.writeUInt32LE(b.length);
  return Buffer.concat([len, b]);
}

const ZERO32 = Buffer.alloc(32);

export interface BadgeMintPlan {
  /** Pays, is the seed base, the mint authority and (unless locked) the metadata update authority. */
  issuer: string;
  wallet: string;
  badgeId: string;
  metadata: OnChainMetadata;
  /** getMinimumBalanceForRentExemption(badgeAccountSize(metadata)), asked of the node. */
  rentExemptLamports: number;
  /** From classifyBadgeAccount: what the unissued address already holds. */
  existingLamports: number;
  /** Set the metadata update authority to None as the last step. See docs/badges.md. */
  lockMetadata?: boolean;
}

/**
 * Every instruction that issues one badge, in order. One transaction: either
 * all of it lands or none of it does, so a half-made badge cannot exist.
 */
export function badgeMintInstructions(p: BadgeMintPlan): TransactionInstruction[] {
  const issuer = pubkey("issuer", p.issuer);
  const wallet = pubkey("wallet", p.wallet);
  const badge = badgeById(p.badgeId);
  const m = p.metadata;
  if (m?.name !== badge.name) throw new BadgeError(`metadata name "${m?.name}" is not the badge's ("${badge.name}")`);
  if (m.symbol !== BADGE_SYMBOL) throw new BadgeError(`symbol must be ${BADGE_SYMBOL}`);
  if (!/^https:\/\/\S+$/.test(m.uri) || m.uri.length > 200) throw new BadgeError(`badge uri must be an https URL of at most 200 characters: ${m.uri}`);
  const rent = count("rent-exempt lamports", p.rentExemptLamports);
  if (rent === 0) throw new BadgeError("rent-exempt lamports is 0: it was not asked of the node");
  const existing = count("existing lamports", p.existingLamports);

  const seed = badgeSeed(badge.id, wallet.toBase58());
  const mint = badgeMintAddress(issuer.toBase58(), badge.id, wallet.toBase58());
  const ata = badgeTokenAccount(wallet.toBase58(), mint);
  const T22 = TOKEN_2022_PROGRAM_ID;
  const ix = (keys: { pubkey: PublicKey; isSigner: boolean; isWritable: boolean }[], data: Buffer, programId = T22) =>
    new TransactionInstruction({ programId, keys, data });
  const w = (pk: PublicKey) => ({ pubkey: pk, isSigner: false, isWritable: true });
  const r = (pk: PublicKey) => ({ pubkey: pk, isSigner: false, isWritable: false });
  const s = (pk: PublicKey, writable = false) => ({ pubkey: pk, isSigner: true, isWritable: writable });

  const out: TransactionInstruction[] = [];
  const need = rent - existing;
  if (need > 0) out.push(SystemProgram.transfer({ fromPubkey: issuer, toPubkey: mint, lamports: need }));
  out.push(SystemProgram.allocate({ accountPubkey: mint, basePubkey: issuer, seed, space: BADGE_MINT_SPACE, programId: T22 }));
  out.push(SystemProgram.assign({ accountPubkey: mint, basePubkey: issuer, seed, programId: T22 }));

  // InitializeNonTransferableMint
  out.push(ix([w(mint)], Buffer.from([32])));
  // MetadataPointer::Initialize — authority None (nobody can repoint it), metadata at the mint itself
  out.push(ix([w(mint)], Buffer.concat([Buffer.from([39, 0]), ZERO32, mint.toBuffer()])));
  // InitializeMint2 — decimals 0, mint authority the issuer, freeze authority None
  out.push(ix([w(mint)], Buffer.concat([Buffer.from([20, 0]), issuer.toBuffer(), Buffer.from([0])])));
  // TokenMetadata::Initialize
  out.push(ix(
    [w(mint), r(issuer), r(mint), s(issuer)],
    Buffer.concat([Buffer.from(METADATA_INITIALIZE), borshString(m.name), borshString(m.symbol), borshString(m.uri)]),
  ));
  // CreateIdempotent associated token account for the wallet
  out.push(ix(
    [s(issuer, true), w(ata), r(wallet), r(mint), r(SystemProgram.programId), r(T22)],
    Buffer.from([1]), ASSOCIATED_TOKEN_PROGRAM_ID,
  ));
  // MintTo exactly one
  const one = Buffer.alloc(9);
  one[0] = 7;
  one.writeBigUInt64LE(1n, 1);
  out.push(ix([w(mint), w(ata), s(issuer)], one));
  // SetAuthority(MintTokens → None): the supply is fixed at one, forever
  out.push(ix([w(mint), s(issuer)], Buffer.from([6, 0, 0])));
  if (p.lockMetadata) {
    out.push(ix([w(mint), s(issuer)], Buffer.concat([Buffer.from(METADATA_UPDATE_AUTHORITY), ZERO32])));
  }
  return out;
}

// --------------------------------------------------------- what it says

export function badge2022Uri(badgeId: string, site: string): string {
  badgeById(badgeId);
  return `${site}/badges/t22/${badgeId}.json`;
}

export function badge2022OnChain(badgeId: string, site: string): OnChainMetadata {
  const b = badgeById(badgeId);
  return { name: b.name, symbol: BADGE_SYMBOL, uri: badge2022Uri(b.id, site) };
}

const DISCLAIMER =
  "This badge is a record, not an asset: it has no monetary value, carries no yield, " +
  "claim or redemption, is not a carbon credit, and cannot be transferred.";

/** The off-chain JSON the uri points at. One file per badge, the same for every holder. */
export function badge2022Document(badgeId: string, site: string) {
  const b = badgeById(badgeId);
  const image = `${site}/badges/t22/${b.id}.png`;
  const what = b.kind === "funded"
    ? `Awarded to a wallet that funded at least ${b.trees!.toLocaleString("en-US")} trees, each of which was ` +
      `planted, evidenced and issued to that wallet as a Sapling Network certificate.`
    : `Awarded to a wallet that recorded a planting session at a published Sapling Network planting event, ` +
      `accepted under that event's rule: signed off on site by an event lead, or recorded by an elected member.`;
  return {
    name: b.name,
    symbol: BADGE_SYMBOL,
    description: `${what} ${DISCLAIMER}`,
    image,
    external_url: `${site}/plant/`,
    attributes: [
      { trait_type: "Badge", value: b.name.replace(/^Sapling /, "") },
      ...(b.kind === "funded" ? [{ trait_type: "Trees funded", value: `${b.trees} or more` }] : [{ trait_type: "Earned by", value: "Witnessed planting" }]),
      { trait_type: "Transferable", value: "No" },
    ],
    properties: { category: "image", files: [{ uri: image, type: "image/png" }] },
  };
}
