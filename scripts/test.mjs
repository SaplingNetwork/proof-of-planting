/**
 * npm test. Runs every test/*.test.ts, except files that mark themselves
 * `// needs: ...` when what they need is not here (see test/needs.ts). Those
 * are listed before and after the run, so a clone of the public repository
 * shows what it did not check instead of looking like a full pass.
 */
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SIBLINGS = {
  site: join(ROOT, "..", "Sapling Network", "sapling-v6"),
  app: join(ROOT, "..", "sapling-field", "src"),
  records: join(ROOT, "records"),
};
const present = (s) =>
  existsSync(SIBLINGS[s]) && (s !== "records" || readdirSync(SIBLINGS[s]).some((f) => f.endsWith(".json")));

const run = [];
const skipped = [];
for (const f of readdirSync(join(ROOT, "test")).filter((n) => n.endsWith(".test.ts")).sort()) {
  const head = readFileSync(join(ROOT, "test", f), "utf8").split("\n").slice(0, 15).join("\n");
  const m = head.match(/^\/\/ needs: ([a-z, ]+)$/m);
  const wants = m ? m[1].split(",").map((s) => s.trim()).filter(Boolean) : [];
  for (const w of wants) if (!(w in SIBLINGS)) throw new Error(`${f}: unknown need "${w}" (known: ${Object.keys(SIBLINGS).join(", ")})`);
  const missing = wants.filter((w) => !present(w));
  if (missing.length) skipped.push(`${f} (needs ${missing.join(", ")})`);
  else run.push(join("test", f));
}

const note = skipped.length
  ? `\n⚠ ${skipped.length} test file(s) NOT RUN: they read repositories that are not part of this one.\n` +
    skipped.map((s) => `   - ${s}`).join("\n") + "\n"
  : "";
if (note) console.log(note);
const r = spawnSync(process.execPath, ["--test", "--experimental-strip-types", ...run], { cwd: ROOT, stdio: "inherit" });
if (note) console.log(note);
process.exit(r.status ?? 1);
