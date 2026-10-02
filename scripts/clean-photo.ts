/**
 * Check a photograph for hidden metadata, and write a clean copy if it has any.
 *
 *   node --experimental-strip-types scripts/clean-photo.ts photo.jpg
 *     → photo.clean.jpg (the picture bytes are not re-encoded)
 *
 *   node --experimental-strip-types scripts/clean-photo.ts --check <dir>
 *     → exits 1 if any file in <dir> carries metadata; prints "OK <n>" otherwise.
 *       The site build runs this on evidence/ before anything is published.
 *
 * Clean BEFORE the record is written: the record's fingerprint is the sha256
 * of the published bytes, and cleaning changes them. See src/photo-metadata.ts.
 */
import fs from "node:fs";
import path from "node:path";
import { hiddenMetadata, stripMetadata } from "../src/photo-metadata.ts";

const args = process.argv.slice(2);

if (args[0] === "--check") {
  const dir = args[1];
  if (!dir || !fs.statSync(dir, { throwIfNoEntry: false })?.isDirectory()) {
    console.error(`Not a folder: ${dir}`);
    process.exit(2);
  }
  // text files (a badge's JSON, the folder's README) carry no picture metadata; anything else is checked
  const files = fs.readdirSync(dir).filter((f) => !/\.(html|md|json|txt|css|js)$/i.test(f));
  const bad = files.flatMap((f) => {
    const found = hiddenMetadata(fs.readFileSync(path.join(dir, f)));
    return found.length ? [`${f}: ${found.join(", ")}`] : [];
  });
  if (bad.length) {
    console.error(bad.join("\n"));
    process.exit(1);
  }
  console.log(`OK ${files.length}`);
  process.exit(0);
}

const file = args[0];
if (!file || !fs.existsSync(file)) {
  console.error("Usage: clean-photo.ts <file>   |   clean-photo.ts --check <dir>");
  process.exit(2);
}
const bytes = fs.readFileSync(file);
const found = hiddenMetadata(bytes);
if (found.length === 0) {
  console.log(`  ${path.basename(file)}: nothing hidden, publish as it is.`);
  process.exit(0);
}
console.log(`  ${path.basename(file)} carries: ${found.join(", ")}`);
const clean = stripMetadata(bytes);
if (!clean || hiddenMetadata(clean).length) {
  console.error("  Could not clean this format here. Export it again as JPEG or PNG without metadata.");
  process.exit(1);
}
const ext = path.extname(file);
const out = path.join(path.dirname(file), `${path.basename(file, ext)}.clean${ext}`);
fs.writeFileSync(out, clean);
console.log(`  wrote ${out} — use this one, and take its fingerprint for the record.`);
