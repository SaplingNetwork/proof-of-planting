/**
 * Some tests read the project's other repositories: the site (Sapling Network/,
 * private), the field app (sapling-field/, private) and the local batch records
 * (records/, kept out of git). Next to them, in the founder's tree, those tests
 * run. In a clone of this public repository they are skipped, and say so:
 * a skipped test is reported as skipped, never as passed.
 *
 * A whole file that needs one marks itself in its first lines:
 *     // needs: site, app
 * and scripts/test.mjs leaves it out, listing it. A single test inside a file
 * that otherwise stands alone passes needs(...) as its options.
 */
import { existsSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const SIBLINGS = {
  site: join(ROOT, "..", "Sapling Network", "sapling-v6"),
  app: join(ROOT, "..", "sapling-field", "src"),
  records: join(ROOT, "records"),
} as const;

export type Sibling = keyof typeof SIBLINGS;

/** records/ counts only when it holds a record: an empty folder proves nothing. */
export function present(s: Sibling): boolean {
  if (!existsSync(SIBLINGS[s])) return false;
  return s !== "records" || readdirSync(SIBLINGS[s]).some((f) => f.endsWith(".json"));
}

export function needs(...what: Sibling[]): { skip?: string } {
  const missing = what.filter((s) => !present(s));
  return missing.length ? { skip: `needs ${missing.join(", ")}, which is not part of the public repository` } : {};
}
