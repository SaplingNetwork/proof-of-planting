/**
 * Builds the browser copies of the rules, so no page keeps its own:
 *
 *   sapling-v6/ops/sapling-ops.js  window.SaplingOps    the desk     (src/desk-bundle.ts)
 *   sapling-v6/order-rule.js       window.SaplingOrder  public pages (src/site-bundle.ts)
 *
 *   node --experimental-strip-types scripts/build-desk-bundle.ts          write them
 *   node --experimental-strip-types scripts/build-desk-bundle.ts --check  only say whether they are current
 */
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SITE = join(ROOT, "..", "Sapling Network", "sapling-v6");
export const DESK_BUNDLE = join(SITE, "ops", "sapling-ops.js");
export const SITE_BUNDLE = join(SITE, "order-rule.js");

export const BUNDLES = [
  { file: DESK_BUNDLE, entry: "desk-bundle.ts", globalName: "SaplingOps" },
  { file: SITE_BUNDLE, entry: "site-bundle.ts", globalName: "SaplingOrder" },
];

async function bundle(entry: string, globalName: string): Promise<string> {
  const r = await build({
    entryPoints: [join(ROOT, "src", entry)],
    bundle: true, minify: true, format: "iife", globalName,
    target: "es2020", write: false, logLevel: "silent",
  });
  return r.outputFiles[0].text;
}

export const deskBundle = () => bundle("desk-bundle.ts", "SaplingOps");
export const siteBundle = () => bundle("site-bundle.ts", "SaplingOrder");

/** Line endings aside: git on Windows may check the files out with CRLF. */
export const lf = (s: string) => s.replace(/\r\n/g, "\n");

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  let stale = 0;
  for (const b of BUNDLES) {
    const text = await bundle(b.entry, b.globalName);
    const current = fs.existsSync(b.file) ? lf(fs.readFileSync(b.file, "utf8")) : "";
    if (process.argv.includes("--check")) {
      if (current !== text) stale++;
      console.log(`${current === text ? "current" : "OUT OF DATE (npm run build:desk)"}: ${b.file}`);
    } else {
      fs.writeFileSync(b.file, text);
      console.log(`${current === text ? "unchanged" : "written"}: ${b.file} (${text.length} bytes)`);
    }
  }
  process.exitCode = stale ? 1 : 0;
}
