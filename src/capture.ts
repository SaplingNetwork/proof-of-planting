/**
 * Capture chain — how evidence is sealed in the field (proof-of-planting/capture/v1).
 *
 * The field app photographs a planting and, at the moment of each shot, records
 * the photo's sha256 together with the time and the device's location fix. Each
 * entry also carries the hash of the entry before it, so the entries form a
 * chain: changing a photo, dropping one, inserting one or reordering them breaks
 * a link that anyone can recompute. The last link — the head — is what gets
 * signed and, later, anchored on-chain alongside the batch record.
 *
 * WHAT THIS PROVES, AND WHAT IT DOES NOT
 * --------------------------------------
 * It proves the photos and fixes were not altered after capture, and that none
 * were added, removed or reordered. It does NOT prove the location is genuine:
 * a phone's position can be faked, and an app cannot detect every way of doing
 * it. Android reports some mocked fixes and we record that flag; the rest rests
 * on corroboration — a public event site, a partner's certificate, a same-day
 * anchor. The format records these facts; it does not overstate them.
 *
 * ONE SOURCE OF TRUTH
 * -------------------
 * This file is copied byte for byte into the field app (sapling-field/src/core/).
 * test/capture.test.ts fails if the two copies differ, so the phone and the desk
 * can never disagree about what a valid package is.
 *
 * The hash function is injected: Node uses node:crypto, the app uses expo-crypto.
 * Both must return lowercase hex sha256 of the bytes they are given.
 */
import { canonicalize } from "./canonical.ts";

export const CAPTURE_SCHEMA = "proof-of-planting/capture/v1" as const;

/** Lowercase hex sha256 of the given bytes. */
export type Hasher = (data: Uint8Array) => Promise<string>;

export type CaptureMode = "tree" | "plot";

export interface CaptureHeader {
  schema: typeof CAPTURE_SCHEMA;
  /** Random identifier, fixed when the session is opened. */
  sessionId: string;
  createdAt: string;
  /**
   * "tree": one capture per tree, so every tree gets its own position — the
   * record can claim tree precision and each tree can be revisited later.
   * "plot": captures cover an area; the record claims plot or site precision.
   */
  mode: CaptureMode;
  species: string;
  /** Human name of the site, e.g. "OGM Çatalca planting day". */
  site: string;
  expected?: number;
  note?: string;
  device: { os: string; osVersion: string; app: string };
  /** Present once a wallet signs the package. */
  capturer?: { wallet: string };
}

export interface CaptureFix {
  lat: number;
  lon: number;
  /** Radius of uncertainty in metres, as the device reports it. */
  accuracy: number | null;
  altitude: number | null;
  heading: number | null;
  /** Android's mock-location flag; null where the platform does not say. */
  mocked: boolean | null;
  /** When the device computed this fix — not the same instant as the photo. */
  fixAt: string;
}

export interface CaptureEntry {
  /** 1-based position in the chain. */
  seq: number;
  /** Hash of the previous entry, or of the header for the first entry. */
  prev: string;
  photo: { file: string; sha256: string; bytes: number };
  /** When the shutter fired, device clock. */
  capturedAt: string;
  fix: CaptureFix | null;
  /** Tree number in tree mode. */
  tree?: number;
  note?: string;
}

export interface CaptureSignature {
  wallet: string;
  /** The exact message that was signed; see signingMessage(). */
  message: string;
  /** Base58 ed25519 signature over the UTF-8 bytes of `message`. */
  signature: string;
}

export interface CapturePackage {
  header: CaptureHeader;
  entries: CaptureEntry[];
  /** Hash of the last entry, or of the header when there are no entries. */
  head: string;
  signature?: CaptureSignature;
}

const bytesOf = (s: string) => new TextEncoder().encode(s);

export function genesis(header: CaptureHeader, hash: Hasher): Promise<string> {
  return hash(bytesOf(canonicalize(header)));
}

export function entryHash(entry: CaptureEntry, hash: Hasher): Promise<string> {
  return hash(bytesOf(canonicalize(entry)));
}

/** Start an empty package. */
export async function openPackage(header: CaptureHeader, hash: Hasher): Promise<CapturePackage> {
  return { header, entries: [], head: await genesis(header, hash) };
}

/**
 * Append one capture. Returns a new package; the input is not modified.
 * `seq` and `prev` are filled in here so no caller can get them wrong.
 */
export async function appendCapture(
  pkg: CapturePackage,
  capture: Omit<CaptureEntry, "seq" | "prev">,
  hash: Hasher,
): Promise<CapturePackage> {
  const entry: CaptureEntry = { seq: pkg.entries.length + 1, prev: pkg.head, ...capture };
  return { ...pkg, entries: [...pkg.entries, entry], head: await entryHash(entry, hash), signature: undefined };
}

/**
 * The message a capturer's wallet signs. It moves no funds and says so first,
 * because "sign this" is exactly what wallet-draining scams ask for.
 */
export function signingMessage(pkg: CapturePackage): string {
  return [
    "Sapling Network — field evidence",
    "This signature does not move funds.",
    `session: ${pkg.header.sessionId}`,
    `captures: ${pkg.entries.length}`,
    `head: ${pkg.head}`,
  ].join("\n");
}

export interface CaptureReport {
  /** Anything here means the package must not be used as evidence. */
  problems: string[];
  /** Facts a reviewer should see before accepting the package. */
  warnings: string[];
}

/** Thresholds for warnings. Not validity rules: a reviewer decides. */
export const WARN_ACCURACY_M = 50;
export const WARN_FIX_AGE_S = 60;

/**
 * Check a package end to end.
 *
 * `photoBytes`, when given, is asked for each entry's file and must return its
 * bytes (or null if missing); the photo hashes and sizes are then checked too.
 * Without it only the chain is checked.
 */
export async function verifyPackage(
  pkg: CapturePackage,
  hash: Hasher,
  photoBytes?: (file: string) => Promise<Uint8Array | null>,
): Promise<CaptureReport> {
  const problems: string[] = [];
  const warnings: string[] = [];

  if (pkg?.header?.schema !== CAPTURE_SCHEMA) {
    problems.push(`header.schema must be ${CAPTURE_SCHEMA}`);
    return { problems, warnings };
  }
  if (pkg.header.mode !== "tree" && pkg.header.mode !== "plot") problems.push("header.mode must be tree or plot");

  let link = await genesis(pkg.header, hash);
  const files = new Set<string>();
  let lastTime = "";

  for (let i = 0; i < pkg.entries.length; i++) {
    const e = pkg.entries[i];
    const at = `entry ${i + 1}`;
    if (e.seq !== i + 1) problems.push(`${at}: seq is ${e.seq}, expected ${i + 1}`);
    if (e.prev !== link) problems.push(`${at}: does not link to the entry before it`);
    link = await entryHash(e, hash);

    if (files.has(e.photo.file)) problems.push(`${at}: photo file ${e.photo.file} used twice`);
    files.add(e.photo.file);
    if (!/^[0-9a-f]{64}$/.test(e.photo.sha256)) problems.push(`${at}: photo.sha256 is not a sha256`);

    if (lastTime && e.capturedAt < lastTime) problems.push(`${at}: captured before the entry before it`);
    lastTime = e.capturedAt;

    if (pkg.header.mode === "tree" && e.tree !== i + 1) problems.push(`${at}: tree number is ${e.tree}, expected ${i + 1}`);

    if (!e.fix) warnings.push(`${at}: no location fix`);
    else {
      if (e.fix.mocked === true) warnings.push(`${at}: the device reported this location as MOCKED`);
      if (e.fix.accuracy === null || e.fix.accuracy > WARN_ACCURACY_M)
        warnings.push(`${at}: location accuracy ${e.fix.accuracy ?? "unknown"} m`);
      const age = (Date.parse(e.capturedAt) - Date.parse(e.fix.fixAt)) / 1000;
      if (!(age <= WARN_FIX_AGE_S)) warnings.push(`${at}: location fix was ${Math.round(age)} s old at capture`);
    }

    if (photoBytes) {
      const b = await photoBytes(e.photo.file);
      if (!b) problems.push(`${at}: photo file ${e.photo.file} is missing`);
      else {
        if (b.length !== e.photo.bytes) problems.push(`${at}: photo is ${b.length} bytes, entry says ${e.photo.bytes}`);
        if ((await hash(b)) !== e.photo.sha256) problems.push(`${at}: photo does not match its sha256`);
      }
    }
  }

  if (pkg.head !== link) problems.push("head does not match the last entry");
  if (pkg.signature && pkg.signature.message !== signingMessage(pkg))
    problems.push("signature was made over a different package");

  return { problems, warnings };
}
