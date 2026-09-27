/**
 * Sapling screening — does each photo in a capture package show a planted sapling?
 *
 * This runs at the desk, after a package has been imported and verified. It asks
 * an image classifier (a vision model, injected so the logic can be tested
 * without one) whether each shot shows a young tree in the ground, and reports
 * the answers as warnings for the reviewer.
 *
 * WHAT IT IS NOT
 * --------------
 * It is not a validity rule and it is not part of the chain or the record. A
 * model can be wrong both ways: it may miss a thin sapling against bare soil,
 * and it may call a potted plant on a balcony a sapling. A "no" is a reason for
 * a person to look, not a reason to reject; a "yes" proves nothing on its own.
 *
 * Before a photo is classified, its bytes are hashed and compared with the
 * sha256 recorded in the chain, so the verdict is about the photo that was
 * sealed and not about whatever file happens to sit under that name.
 *
 * NOTHING FAILS SILENTLY
 * ----------------------
 * "The model saw a sapling", "the model was unsure" and "the photo could not be
 * screened at all" are three different results and are reported differently.
 * A network error or an unreadable answer never turns into a pass.
 */

import type { CapturePackage, Hasher } from "./capture.ts";
import { SAFE_NAME } from "./capture-import.ts";

export type Sapling = "yes" | "no" | "unclear";

export interface ScreenVerdict {
  sapling: Sapling;
  reason: string;
}

/** Asks a vision model about one image. May throw; the caller reports it. */
export type Classifier = (image: Uint8Array, mime: string) => Promise<ScreenVerdict>;

/** Reads a photo named in the package (entry.photo.file) from wherever it was imported. */
export type PhotoReader = (file: string) => Promise<Uint8Array>;

export const SCREEN_PROMPT = [
  "You are checking field evidence for a tree-planting project.",
  "Look at the photo and decide whether it shows a young tree or sapling planted in the ground outdoors.",
  'Answer "yes" if a sapling or young tree in soil is clearly visible.',
  'Answer "no" if there is no sapling, or if it is a screen, a print, a potted or indoor plant, or a mature tree only.',
  'Answer "unclear" if the photo is too dark, blurred or ambiguous to say.',
  'Reply with JSON only, no other text: {"sapling": "yes" | "no" | "unclear", "reason": "<one short sentence>"}',
].join("\n");

const MIME: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  webp: "image/webp",
};

export function mimeOf(file: string): string | null {
  const ext = file.toLowerCase().split(".").pop() ?? "";
  return MIME[ext] ?? null;
}

/**
 * Turns a model's answer into a verdict. Models wrap JSON in prose or code
 * fences, so the first {...} object is taken. Anything that does not parse to
 * one of the three answers becomes "unclear" with the raw text quoted — never
 * "yes".
 */
export function parseVerdict(text: string): ScreenVerdict {
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  const quoted = JSON.stringify(text.trim().slice(0, 120));
  if (start < 0 || end <= start) return { sapling: "unclear", reason: `unreadable answer: ${quoted}` };
  let obj: unknown;
  try {
    obj = JSON.parse(text.slice(start, end + 1));
  } catch {
    return { sapling: "unclear", reason: `unreadable answer: ${quoted}` };
  }
  const o = obj as { sapling?: unknown; reason?: unknown };
  const s = typeof o.sapling === "string" ? o.sapling.trim().toLowerCase() : "";
  if (s !== "yes" && s !== "no" && s !== "unclear")
    return { sapling: "unclear", reason: `unreadable answer: ${quoted}` };
  const reason = typeof o.reason === "string" && o.reason.trim() ? o.reason.trim() : "no reason given";
  return { sapling: s, reason };
}

export interface ScreenResult {
  seq: number;
  file: string;
  /** null when the photo could not be screened; `error` then says why. */
  verdict: ScreenVerdict | null;
  error?: string;
}

export interface ScreenReport {
  results: ScreenResult[];
  counts: { yes: number; no: number; unclear: number; failed: number };
  warnings: string[];
}

export async function screenPackage(
  pkg: CapturePackage,
  read: PhotoReader,
  classify: Classifier,
  hash: Hasher,
): Promise<ScreenReport> {
  const results: ScreenResult[] = [];
  for (const e of pkg.entries) {
    const file = e.photo.file;
    const fail = (error: string) => results.push({ seq: e.seq, file, verdict: null, error });
    if (!SAFE_NAME.test(file) || file.includes("..")) { fail(`unsafe file name ${JSON.stringify(file)}`); continue; }
    const mime = mimeOf(file);
    if (!mime) { fail(`unsupported image type: ${file}`); continue; }
    let bytes: Uint8Array;
    try {
      bytes = await read(file);
    } catch (err) {
      fail(`photo could not be read: ${(err as Error).message}`);
      continue;
    }
    if ((await hash(bytes)) !== e.photo.sha256) {
      fail("photo file does not match the sha256 sealed in the chain");
      continue;
    }
    try {
      results.push({ seq: e.seq, file, verdict: await classify(bytes, mime) });
    } catch (err) {
      fail(`classifier failed: ${(err as Error).message}`);
    }
  }

  const counts = { yes: 0, no: 0, unclear: 0, failed: 0 };
  const warnings: string[] = [];
  for (const r of results) {
    if (!r.verdict) {
      counts.failed++;
      warnings.push(`entry ${r.seq}: NOT SCREENED — ${r.error}`);
    } else {
      counts[r.verdict.sapling]++;
      if (r.verdict.sapling === "no") warnings.push(`entry ${r.seq}: no sapling seen — ${r.verdict.reason}`);
      if (r.verdict.sapling === "unclear") warnings.push(`entry ${r.seq}: unclear — ${r.verdict.reason}`);
    }
  }
  if (pkg.entries.length === 0) warnings.push("no photos to screen");
  return { results, counts, warnings };
}
