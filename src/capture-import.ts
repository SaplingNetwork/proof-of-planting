/**
 * Importing a capture package at the desk.
 *
 * The phone exports one zip: capture.json and the photos its chain names.
 * verifyPackage checks the chain; this checks the files against it — every
 * named photo present, the same size, the same sha256. Only files the package
 * names are ever written out, so a zip entry called "../../something" is
 * reported and ignored, never extracted.
 */

import { unzipSync } from "fflate";

import { verifyPackage, type CapturePackage, type Hasher, type SignatureVerifier } from "./capture.ts";

export const PACKAGE_FILE = "capture.json";

/**
 * Names that may be written to disk: a plain file name, no directories. The
 * names come from capture.json, which is as untrusted as the rest of the zip.
 */
export const SAFE_NAME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/;
export const SAFE_SESSION_ID = /^[A-Za-z0-9-]{8,64}$/;

export interface ImportReport {
  pkg: CapturePackage | null;
  problems: string[];
  warnings: string[];
  /** The files to write out: capture.json and every photo the chain names. Empty when there are problems. */
  files: Map<string, Uint8Array>;
}

export function namedPhotos(pkg: CapturePackage): { file: string; sha256: string; bytes: number; seq: number }[] {
  const out = [];
  for (const e of pkg.entries) {
    out.push({ ...e.photo, seq: e.seq });
    if (e.burst) out.push({ file: e.burst.file, sha256: e.burst.sha256, bytes: e.burst.bytes, seq: e.seq });
  }
  return out;
}

export async function checkFiles(
  pkg: CapturePackage,
  files: Map<string, Uint8Array>,
  hash: Hasher,
): Promise<{ problems: string[]; warnings: string[] }> {
  const problems: string[] = [];
  const warnings: string[] = [];
  const named = namedPhotos(pkg);
  const seen = new Set<string>();
  for (const p of named) {
    if (seen.has(p.file)) problems.push(`entry ${p.seq}: ${p.file} is named twice in the chain`);
    seen.add(p.file);
    if (!SAFE_NAME.test(p.file) || p.file.includes("..")) {
      problems.push(`entry ${p.seq}: unsafe file name ${JSON.stringify(p.file)}`);
      continue;
    }
    const b = files.get(p.file);
    if (!b) { problems.push(`entry ${p.seq}: ${p.file} is missing from the package`); continue; }
    if (b.length !== p.bytes) problems.push(`entry ${p.seq}: ${p.file} is ${b.length} bytes, the chain says ${p.bytes}`);
    if ((await hash(b)) !== p.sha256) problems.push(`entry ${p.seq}: ${p.file} does not match its sha256 in the chain`);
  }
  const extra = [...files.keys()].filter((n) => n !== PACKAGE_FILE && !seen.has(n) && !n.endsWith("/"));
  if (extra.length) warnings.push(`${extra.length} file(s) in the zip that the chain does not name, ignored: ${extra.join(", ")}`);
  return { problems, warnings };
}

export async function importZip(zip: Uint8Array, hash: Hasher, verifySignature?: SignatureVerifier): Promise<ImportReport> {
  const empty = new Map<string, Uint8Array>();
  let entries: Record<string, Uint8Array>;
  try {
    entries = unzipSync(zip);
  } catch (err) {
    return { pkg: null, problems: [`not a readable zip: ${(err as Error).message}`], warnings: [], files: empty };
  }
  const files = new Map(Object.entries(entries));
  const json = files.get(PACKAGE_FILE);
  if (!json) return { pkg: null, problems: [`${PACKAGE_FILE} is missing from the zip`], warnings: [], files: empty };
  let pkg: CapturePackage;
  try {
    pkg = JSON.parse(new TextDecoder().decode(json)) as CapturePackage;
  } catch (err) {
    return { pkg: null, problems: [`${PACKAGE_FILE} is not valid JSON: ${(err as Error).message}`], warnings: [], files: empty };
  }

  let chain: { problems: string[]; warnings: string[] };
  let onDisk: { problems: string[]; warnings: string[] };
  try {
    chain = await verifyPackage(pkg, hash, undefined, verifySignature);
    onDisk = await checkFiles(pkg, files, hash);
  } catch (err) {
    return { pkg: null, problems: [`${PACKAGE_FILE} is not a capture package: ${(err as Error).message}`], warnings: [], files: empty };
  }
  const problems = [...chain.problems, ...onDisk.problems];
  if (!SAFE_SESSION_ID.test(String(pkg.header?.sessionId))) problems.push(`unsafe session id ${JSON.stringify(pkg.header?.sessionId)}`);
  const warnings = [...chain.warnings, ...onDisk.warnings];
  const out = new Map<string, Uint8Array>();
  if (!problems.length) {
    out.set(PACKAGE_FILE, json);
    for (const p of namedPhotos(pkg)) out.set(p.file, files.get(p.file)!);
  }
  return { pkg, problems, warnings, files: out };
}
