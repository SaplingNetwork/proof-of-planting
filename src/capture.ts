/**
 * Capture chain — how evidence is sealed in the field (proof-of-planting/capture/v1).
 *
 * The field app photographs a planting and, at the moment of each shot, records
 * the photo's sha256 together with the time and the device's location fix. Each
 * entry also carries the hash of the entry before it, so the entries form a
 * chain: changing a photo, dropping one, inserting one or reordering them breaks
 * a link that anyone can recompute. When the session closes, a seal is chained
 * onto the last entry; the hash of the seal — the tip — is what a wallet signs
 * and what later gets anchored on-chain alongside the batch record.
 *
 * WHAT THIS PROVES, AND WHAT IT DOES NOT
 * --------------------------------------
 * It proves the photos and fixes were not altered after capture, and that none
 * were added, removed or reordered. It does NOT prove the location is genuine,
 * and it does not make faking impossible. It raises the cost of faking:
 *
 *   - a session code, generated when the session opens and photographed on a
 *     card, cannot appear in a picture taken before the session existed;
 *   - trusted time taken at open and close exposes a device clock set wrong;
 *   - a location track sampled across the whole session exposes the jumps a
 *     faked position tends to leave, and Android's mock flag is kept;
 *   - a second frame taken a moment after each shot is harder to stage from a
 *     screen or a print than a single still;
 *   - a site area set at open flags shots and track points taken elsewhere;
 *   - in tree mode, trees photographed faster than they could be planted are
 *     flagged, because planting one tree takes longer than MIN_TREE_INTERVAL_S.
 *
 * None of these is a validity rule. They surface as warnings for a reviewer,
 * and the record states which of them were actually present.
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

/**
 * Checks an ed25519 signature: `wallet` and `signature` are base58, `message`
 * the exact bytes that were signed. Injected like the hasher (node:crypto at
 * the desk, the wallet library on the phone).
 */
export type SignatureVerifier = (wallet: string, message: Uint8Array, signature: string) => Promise<boolean>;

export type CaptureMode = "tree" | "plot";

/** A clock reading: the device's own time next to a time it did not set. */
export interface ClockCheck {
  device: string;
  /** From a network source the device does not control; null when offline. */
  trusted: string | null;
  /** Where `trusted` came from, e.g. "https://sapling.network (Date header)". */
  source: string | null;
}

export interface SessionChallenge {
  /** Short random code, e.g. "K7-42". Written on a card and photographed. */
  code: string;
  issuedAt: string;
}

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
  challenge?: SessionChallenge;
  clock?: ClockCheck;
  /**
   * The planting site as a circle, set when the session opens. Shots and track
   * points outside it (beyond their own stated accuracy) are warned about.
   */
  siteArea?: { lat: number; lon: number; radiusM: number };
  /**
   * The capturer's wallet, when it is known as the session opens. The header is
   * hashed into the chain, so it cannot be added afterwards; a package signed
   * later carries the wallet in `signature` only. When both are present they
   * must name the same wallet.
   */
  capturer?: { wallet: string };
  /**
   * The planting event this session was recorded at. Who may plant, and whether
   * a lead has to sign the package off, is the event's rule (events.ts); the
   * header only says which event, and being hashed it cannot be swapped later.
   */
  /** `code`: for an online test event, the code announced when it opened (events.ts, requires "code"). */
  event?: { id: string; code?: string };
  /**
   * A practice session: made to learn the app, never a planting record. It is
   * in the header, so it is in every hash — a practice package cannot be
   * relabelled as a real one. verifyPackage reports it as a problem.
   */
  practice?: true;
  /**
   * The version of the field notice the capturer accepted before the session
   * opened (what is recorded, why, where it goes, who sees it; KVKK md. 10,
   * GDPR art. 13). Hashed like the rest of the header, so the desk can tell
   * which notice a package was made under and the version cannot be added later.
   */
  notice?: string;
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

export interface PhotoRef {
  file: string;
  sha256: string;
  bytes: number;
}

export interface CaptureEntry {
  /** 1-based position in the chain. */
  seq: number;
  /** Hash of the previous entry, or of the header for the first entry. */
  prev: string;
  photo: PhotoRef;
  /** A second frame taken shortly after the first, and how long after. */
  burst?: PhotoRef & { afterMs: number };
  /** When the shutter fired, device clock. */
  capturedAt: string;
  fix: CaptureFix | null;
  /** Tree number in tree mode. */
  tree?: number;
  /** The capturer marks the shots that show the session code card. */
  showsChallenge?: boolean;
  note?: string;
}

export interface TrackPoint {
  at: string;
  lat: number;
  lon: number;
  accuracy: number | null;
  mocked: boolean | null;
}

export interface CaptureSeal {
  /** Hash of the last entry, or of the header when there are no entries. */
  prev: string;
  closedAt: string;
  clock?: ClockCheck;
  /** Positions sampled across the session, independent of the shots. */
  track: TrackPoint[];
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
  /** Present once the session is closed; nothing can be appended after it. */
  seal?: CaptureSeal;
  /** Hash of the seal. The value a wallet signs and an anchor carries. */
  tip?: string;
  signature?: CaptureSignature;
  /**
   * The event lead's sign-off: a second wallet, present at the site, signing
   * leadMessage(). Made after the capturer's signature, because it names the
   * capturer's wallet.
   */
  lead?: CaptureSignature;
}

const bytesOf = (s: string) => new TextEncoder().encode(s);
const hashJson = (v: unknown, hash: Hasher) => hash(bytesOf(canonicalize(v)));

export function genesis(header: CaptureHeader, hash: Hasher): Promise<string> {
  return hashJson(header, hash);
}

export function entryHash(entry: CaptureEntry, hash: Hasher): Promise<string> {
  return hashJson(entry, hash);
}

export function sealHash(seal: CaptureSeal, hash: Hasher): Promise<string> {
  return hashJson(seal, hash);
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
  if (pkg.seal) throw new Error("package is sealed; open a new session to capture more");
  const entry: CaptureEntry = { seq: pkg.entries.length + 1, prev: pkg.head, ...capture };
  return { header: pkg.header, entries: [...pkg.entries, entry], head: await entryHash(entry, hash) };
}

/** Close the session. After this the package can be signed, not extended. */
export async function sealPackage(
  pkg: CapturePackage,
  seal: Omit<CaptureSeal, "prev">,
  hash: Hasher,
): Promise<CapturePackage> {
  if (pkg.seal) throw new Error("package is already sealed");
  const full: CaptureSeal = { prev: pkg.head, ...seal };
  return { header: pkg.header, entries: pkg.entries, head: pkg.head, seal: full, tip: await sealHash(full, hash) };
}

/**
 * The message a capturer's wallet signs. It moves no funds and says so first,
 * because "sign this" is exactly what wallet-draining scams ask for.
 */
export function signingMessage(pkg: CapturePackage): string {
  if (!pkg.tip) throw new Error("seal the package before signing it");
  return [
    "Sapling Network — field evidence",
    "This signature does not move funds.",
    `session: ${pkg.header.sessionId}`,
    `captures: ${pkg.entries.length}`,
    `tip: ${pkg.tip}`,
  ].join("\n");
}

/**
 * The message an event lead signs to say: I was at this event and this session
 * was recorded there. It names the event, the session, who captured it, how
 * many captures and the tip, so the sign-off cannot be moved to another
 * package, another event or another capturer.
 */
export function leadMessage(pkg: CapturePackage): string {
  if (!pkg.tip) throw new Error("seal the package before a lead signs it off");
  if (!pkg.header.event) throw new Error("only a session recorded at an event has a lead");
  const capturer = pkg.signature?.wallet ?? pkg.header.capturer?.wallet;
  if (!capturer) throw new Error("the capturer signs first: the lead's sign-off names the capturer's wallet");
  return leadMessageOf({ event: pkg.header.event.id, session: pkg.header.sessionId, capturer, captures: pkg.entries.length, tip: pkg.tip });
}

/**
 * The same message from its five facts. The lead's phone does not hold the
 * package — it is shown these facts by the capturer's phone and signs them; the
 * capturer's phone then checks the signature against leadMessage(pkg), so a
 * request that misstated any of them yields a sign-off that does not fit.
 */
export function leadMessageOf(f: { event: string; session: string; capturer: string; captures: number; tip: string }): string {
  return [
    "Sapling Network — lead sign-off",
    "This signature does not move funds.",
    `event: ${f.event}`,
    `session: ${f.session}`,
    `capturer: ${f.capturer}`,
    `captures: ${f.captures}`,
    `tip: ${f.tip}`,
  ].join("\n");
}

/** What verifyPackage says about a practice session. Shown as its own state by the app. */
export const PRACTICE_PROBLEM = "practice session: made to learn the app, not a planting record";

export interface CaptureReport {
  /** Anything here means the package must not be used as evidence. */
  problems: string[];
  /** Facts a reviewer should see before accepting the package. */
  warnings: string[];
}

/** Thresholds for warnings. Not validity rules: a reviewer decides. */
export const WARN_ACCURACY_M = 50;
export const WARN_FIX_AGE_S = 60;
export const WARN_CLOCK_DRIFT_S = 120;
/** Faster than any walker or vehicle at a planting site: a jump, not a move. */
export const WARN_TRACK_SPEED_MS = 50;
export const MAX_BURST_MS = 3000;
/**
 * Planting one tree and photographing it takes longer than this. In tree mode,
 * if more than a fifth of the gaps between trees are shorter, the session was
 * captured faster than it could have been planted.
 */
export const MIN_TREE_INTERVAL_S = 20;
export const FAST_SHARE = 0.2;

function metres(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(s));
}

/**
 * A time as the app writes it: Date.toISOString(), and nothing else. Every
 * check below subtracts or compares times, and an unreadable one used to make
 * them quietly pass: NaN is not greater than any threshold, so a package with
 * "capturedAt": "soon" raised no speed, drift or track warning at all
 * (24 Oct 2026 audit). Such a package now has a problem instead.
 */
export function isTime(s: unknown): s is string {
  if (typeof s !== "string") return false;
  const t = Date.parse(s);
  return Number.isFinite(t) && new Date(t).toISOString() === s;
}

function clockWarnings(label: string, c: ClockCheck | undefined, out: string[]): void {
  if (!c) { out.push(`${label}: no clock check`); return; }
  if (!c.trusted) { out.push(`${label}: no trusted time (device was offline)`); return; }
  if (!isTime(c.device) || !isTime(c.trusted)) return; // a problem already, from checkTimes
  const drift = Math.abs(Date.parse(c.device) - Date.parse(c.trusted)) / 1000;
  if (drift > WARN_CLOCK_DRIFT_S) out.push(`${label}: device clock was ${Math.round(drift)} s away from trusted time`);
}

/**
 * Check a package end to end.
 *
 * `photoBytes`, when given, is asked for each file and must return its bytes
 * (or null if missing); photo hashes and sizes are then checked too. Without
 * it only the chain is checked.
 *
 * `verifySignature`, when given, checks a wallet signature cryptographically.
 * Without it a signed package gets a warning that the signature was not
 * checked — never a silent pass, because a signature string anyone could type
 * proves nothing until it is verified.
 */
export async function verifyPackage(
  pkg: CapturePackage,
  hash: Hasher,
  photoBytes?: (file: string) => Promise<Uint8Array | null>,
  verifySignature?: SignatureVerifier,
): Promise<CaptureReport> {
  const problems: string[] = [];
  const warnings: string[] = [];

  if (pkg?.header?.schema !== CAPTURE_SCHEMA) {
    problems.push(`header.schema must be ${CAPTURE_SCHEMA}`);
    return { problems, warnings };
  }
  const h = pkg.header;
  if (h.mode !== "tree" && h.mode !== "plot") problems.push("header.mode must be tree or plot");
  if (h.practice) problems.push(PRACTICE_PROBLEM);
  if (!h.practice && !h.notice) warnings.push("no field notice: the capturer was not shown what is recorded and why");

  /* Every time in the package, before anything is computed from one. */
  const time = (where: string, s: unknown, nullable = false) => {
    if (nullable && s === null) return;
    if (!isTime(s)) problems.push(`${where} is not a time (${JSON.stringify(s)?.slice(0, 40)})`);
  };
  const clockTimes = (where: string, c: ClockCheck | undefined) => {
    if (!c) return;
    time(`${where}.device`, c.device);
    time(`${where}.trusted`, c.trusted, true);
  };
  clockTimes("header.clock", h.clock);
  if (h.challenge) time("header.challenge.issuedAt", h.challenge.issuedAt);
  for (let i = 0; i < (pkg.entries ?? []).length; i++) {
    const e = pkg.entries[i];
    time(`entry ${i + 1}: capturedAt`, e.capturedAt);
    if (e.fix) time(`entry ${i + 1}: fix.fixAt`, e.fix.fixAt);
  }
  if (pkg.seal) {
    time("seal.closedAt", pkg.seal.closedAt);
    clockTimes("seal.clock", pkg.seal.clock);
    (pkg.seal.track ?? []).forEach((p, i) => time(`track point ${i + 1}: at`, p.at));
  }

  let link = await genesis(h, hash);
  const files = new Set<string>();
  /* The same photo under two names would count as two trees: names are the
     capturer's to choose, the bytes are not. */
  const photos = new Map<string, string>();
  let lastTime = "";

  const checkPhoto = async (at: string, p: PhotoRef, what: string) => {
    if (files.has(p.file)) problems.push(`${at}: ${what} file ${p.file} used twice`);
    files.add(p.file);
    if (!/^[0-9a-f]{64}$/.test(p.sha256)) problems.push(`${at}: ${what}.sha256 is not a sha256`);
    else if (photos.has(p.sha256)) problems.push(`${at}: ${what} is the same photo as ${photos.get(p.sha256)}`);
    else photos.set(p.sha256, `${at} ${what}`);
    if (!photoBytes) return;
    const b = await photoBytes(p.file);
    if (!b) { problems.push(`${at}: ${what} file ${p.file} is missing`); return; }
    if (b.length !== p.bytes) problems.push(`${at}: ${what} is ${b.length} bytes, entry says ${p.bytes}`);
    if ((await hash(b)) !== p.sha256) problems.push(`${at}: ${what} does not match its sha256`);
  };

  for (let i = 0; i < pkg.entries.length; i++) {
    const e = pkg.entries[i];
    const at = `entry ${i + 1}`;
    if (e.seq !== i + 1) problems.push(`${at}: seq is ${e.seq}, expected ${i + 1}`);
    if (e.prev !== link) problems.push(`${at}: does not link to the entry before it`);
    link = await entryHash(e, hash);

    await checkPhoto(at, e.photo, "photo");
    if (e.burst) {
      await checkPhoto(at, e.burst, "burst");
      if (!(e.burst.afterMs > 0 && e.burst.afterMs <= MAX_BURST_MS))
        warnings.push(`${at}: second frame ${e.burst.afterMs} ms after the first`);
    }

    if (lastTime && e.capturedAt < lastTime) problems.push(`${at}: captured before the entry before it`);
    lastTime = e.capturedAt;
    if (h.challenge && e.capturedAt < h.challenge.issuedAt)
      problems.push(`${at}: captured before the session code existed`);

    if (h.mode === "tree" && e.tree !== i + 1) problems.push(`${at}: tree number is ${e.tree}, expected ${i + 1}`);

    if (!e.fix) warnings.push(`${at}: no location fix`);
    else {
      if (e.fix.mocked === true) warnings.push(`${at}: the device reported this location as MOCKED`);
      if (e.fix.accuracy === null || e.fix.accuracy > WARN_ACCURACY_M)
        warnings.push(`${at}: location accuracy ${e.fix.accuracy ?? "unknown"} m`);
      const age = (Date.parse(e.capturedAt) - Date.parse(e.fix.fixAt)) / 1000;
      if (!(age <= WARN_FIX_AGE_S)) warnings.push(`${at}: location fix was ${Math.round(age)} s old at capture`);
    }
  }

  if (pkg.head !== link) problems.push("head does not match the last entry");

  /* The anti-fake measures: each missing one is said out loud. */
  if (!h.challenge) warnings.push("no session code: nothing ties the photos to the time the session opened");
  else {
    const shown = pkg.entries.filter((e) => e.showsChallenge);
    if (!shown.length) warnings.push(`session code ${h.challenge.code} is not marked on any photo`);
    else if (pkg.entries.length > 1 && !pkg.entries[pkg.entries.length - 1].showsChallenge)
      warnings.push("session code is not on the last photo");
  }
  if (pkg.entries.length && pkg.entries.some((e) => !e.burst)) warnings.push("some shots have no second frame");
  clockWarnings("session open", h.clock, warnings);

  /* Inside the site? A point counts as outside only when it is further from the
     centre than the radius PLUS its own stated uncertainty. */
  const outside = (p: { lat: number; lon: number; accuracy: number | null }) =>
    !!h.siteArea && metres(h.siteArea, p) - (p.accuracy ?? 0) > h.siteArea.radiusM;
  if (!h.siteArea) warnings.push("no site area: shots cannot be checked against the planting site");
  else {
    const out = pkg.entries.filter((e) => e.fix && outside(e.fix)).map((e) => e.seq);
    if (out.length) warnings.push(`${out.length} shot(s) outside the site area: entries ${out.join(", ")}`);
  }

  /* Faster than planting? Only meaningful when one shot is one tree. */
  if (h.mode === "tree" && pkg.entries.length >= 3) {
    const gaps: number[] = [];
    for (let i = 1; i < pkg.entries.length; i++)
      gaps.push((Date.parse(pkg.entries[i].capturedAt) - Date.parse(pkg.entries[i - 1].capturedAt)) / 1000);
    const fast = gaps.filter((g) => g < MIN_TREE_INTERVAL_S).length;
    if (fast / gaps.length > FAST_SHARE)
      warnings.push(`${fast} of ${gaps.length} gaps between trees are under ${MIN_TREE_INTERVAL_S} s — faster than planting`);
  }

  if (!pkg.seal) {
    warnings.push("package is not sealed");
    if (pkg.tip) problems.push("tip present without a seal");
  } else {
    const s = pkg.seal;
    if (s.prev !== link) problems.push("seal does not link to the last entry");
    if (pkg.tip !== (await sealHash(s, hash))) problems.push("tip does not match the seal");
    if (lastTime && s.closedAt < lastTime) problems.push("seal closed before the last capture");
    clockWarnings("session close", s.clock, warnings);

    if (s.track.length < 2) warnings.push("location track has fewer than two points");
    let jumps = 0, mocked = 0;
    for (let i = 0; i < s.track.length; i++) {
      const p = s.track[i];
      if (p.mocked === true) mocked++;
      if (i === 0) continue;
      const q = s.track[i - 1];
      if (!isTime(p.at) || !isTime(q.at)) continue; // a problem already
      const dt = (Date.parse(p.at) - Date.parse(q.at)) / 1000;
      if (dt <= 0) { problems.push(`track point ${i + 1} is not after the one before it`); continue; }
      if (metres(q, p) / dt > WARN_TRACK_SPEED_MS) jumps++;
    }
    if (jumps) warnings.push(`location track jumps ${jumps} time(s) faster than ${WARN_TRACK_SPEED_MS} m/s`);
    if (mocked) warnings.push(`${mocked} track point(s) reported as MOCKED`);
    const away = s.track.filter(outside).length;
    if (away) warnings.push(`${away} track point(s) outside the site area`);
  }

  if (pkg.signature) {
    const sig = pkg.signature;
    if (!pkg.tip) problems.push("signature on an unsealed package");
    else if (sig.message !== signingMessage(pkg)) problems.push("signature was made over a different package");
    else if (!verifySignature) warnings.push("signed, but the signature was not checked here");
    else {
      try {
        if (!(await verifySignature(sig.wallet, bytesOf(sig.message), sig.signature)))
          problems.push(`signature does not verify for wallet ${sig.wallet}`);
      } catch (err) {
        // Not a pass, and not the same claim as "it does not verify" either.
        problems.push(`signature could not be checked: ${(err as Error).message}`);
      }
    }
    if (h.capturer && h.capturer.wallet !== sig.wallet)
      problems.push(`signed by ${sig.wallet}, but the session was opened by ${h.capturer.wallet}`);
  }

  if (pkg.lead) {
    const lead = pkg.lead;
    if (!pkg.tip) problems.push("lead sign-off on an unsealed package");
    else if (!h.event) problems.push("lead sign-off on a session that names no event");
    else if (!pkg.signature && !h.capturer) problems.push("lead sign-off before the capturer is known");
    else if (lead.message !== leadMessage(pkg)) problems.push("lead sign-off was made over a different package");
    else if (!verifySignature) warnings.push("signed off by a lead, but that signature was not checked here");
    else {
      try {
        if (!(await verifySignature(lead.wallet, bytesOf(lead.message), lead.signature)))
          problems.push(`lead sign-off does not verify for wallet ${lead.wallet}`);
      } catch (err) {
        problems.push(`lead sign-off could not be checked: ${(err as Error).message}`);
      }
    }
    if (pkg.signature && pkg.signature.wallet === lead.wallet)
      warnings.push("the lead signed off their own session: no second person confirmed it");
  }

  return { problems, warnings };
}
