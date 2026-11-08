/**
 * Builds the desk's window.SaplingOps from src/desk-bundle.ts.
 *
 *   node --experimental-strip-types scripts/build-desk-bundle.ts          write it
 *   node --experimental-strip-types scripts/build-desk-bundle.ts --check  only say whether it is current
 */
import fs from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
export const DESK_BUNDLE = join(ROOT, "..", "Sapling Network", "sapling-v6", "ops", "sapling-ops.js");

export async function deskBundle(): Promise<string> {
  const r = await build({
    entryPoints: [join(ROOT, "src", "desk-bundle.ts")],
    bundle: true, minify: true, format: "iife", globalName: "SaplingOps",
    target: "es2020", write: false, logLevel: "silent",
  });
  return r.outputFiles[0].text;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const text = await deskBundle();
  // Line endings aside: git on Windows may check the file out with CRLF.
  const current = fs.existsSync(DESK_BUNDLE) ? fs.readFileSync(DESK_BUNDLE, "utf8").replace(/\r\n/g, "\n") : "";
  if (process.argv.includes("--check")) {
    console.log(current === text ? "desk bundle is current" : "desk bundle is OUT OF DATE: run npm run build:desk");
    process.exitCode = current === text ? 0 : 1;
  } else {
    fs.writeFileSync(DESK_BUNDLE, text);
    console.log(`${current === text ? "unchanged" : "written"}: ${DESK_BUNDLE} (${text.length} bytes)`);
  }
}
