import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { formatOf, hiddenMetadata, stripMetadata } from "../src/photo-metadata.ts";

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(parts.flatMap((p) => (typeof p === "string" ? [...p].map((c) => c.charCodeAt(0)) : p)));
const seg = (marker: number, body: Uint8Array) => bytes([0xff, marker, (body.length + 2) >> 8, (body.length + 2) & 0xff], [...body]);

/* Smallest JPEG shape the reader walks: SOI, APP0, [extra], SOS with a byte of data, EOI. */
const APP0 = seg(0xe0, bytes("JFIF\0", [1, 1, 0, 0, 1, 0, 1, 0, 0]));
const SCAN = bytes([0xff, 0xda, 0, 2, 0x55, 0xff, 0xd9]);
const jpeg = (...extra: Uint8Array[]) => bytes([0xff, 0xd8], [...APP0], ...extra.map((e) => [...e]), [...SCAN]);

/* EXIF, little-endian TIFF, IFD0 with one entry: the GPS IFD pointer (tag 0x8825). */
const exifGps = seg(0xe1, bytes("Exif\0\0", "II", [42, 0, 8, 0, 0, 0], [1, 0], [0x25, 0x88, 4, 0, 1, 0, 0, 0, 26, 0, 0, 0], [0, 0, 0, 0]));
const exifPlain = seg(0xe1, bytes("Exif\0\0", "II", [42, 0, 8, 0, 0, 0], [1, 0], [0x0f, 0x01, 2, 0, 4, 0, 0, 0, 0, 0, 0, 0], [0, 0, 0, 0]));
const xmp = seg(0xe1, bytes("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta/>"));

const chunk = (type: string, data: string) => bytes([0, 0, 0, data.length], type, data, [0, 0, 0, 0]);
const png = (...extra: Uint8Array[]) =>
  bytes("\x89PNG\r\n\x1a\n", [...chunk("IHDR", "\0".repeat(13))], ...extra.map((e) => [...e]), [...chunk("IDAT", "x")], [...chunk("IEND", "")]);

test("a clean JPEG and PNG have nothing hidden", () => {
  assert.deepEqual(hiddenMetadata(jpeg()), []);
  // an empty APP1 shell, as one of the published photos has, holds nothing
  assert.deepEqual(hiddenMetadata(jpeg(seg(0xe1, bytes()))), []);
  assert.deepEqual(hiddenMetadata(png()), []);
});

test("GPS in EXIF is named as such", () => {
  assert.deepEqual(hiddenMetadata(jpeg(exifGps)), ["EXIF with a GPS position"]);
});

test("EXIF without GPS, XMP and comments are refused too", () => {
  assert.deepEqual(hiddenMetadata(jpeg(exifPlain)), ["EXIF (time, device, possibly position)"]);
  assert.deepEqual(hiddenMetadata(jpeg(xmp)), ["XMP"]);
  assert.deepEqual(hiddenMetadata(jpeg(seg(0xfe, bytes("taken at the north gate")))), ["a comment"]);
});

test("PNG metadata chunks are found", () => {
  assert.deepEqual(hiddenMetadata(png(chunk("eXIf", "II*\0"))), ["EXIF (time, device, possibly position)"]);
  assert.deepEqual(hiddenMetadata(png(chunk("tEXt", "Comment\0north gate"))), ["a text block (Comment)"]);
  assert.deepEqual(hiddenMetadata(png(chunk("iTXt", "XML:com.adobe.xmp\0..."))), ["XMP"]);
});

test("WebP and PDF are checked; an unknown format is not passed as clean", () => {
  const webp = bytes("RIFF", [0, 0, 0, 0], "WEBP", "EXIF", [2, 0, 0, 0], "II");
  assert.deepEqual(hiddenMetadata(webp), ["EXIF (time, device, possibly position)"]);
  assert.deepEqual(hiddenMetadata(bytes("%PDF-1.4 /Producer (x)")), []);
  assert.deepEqual(hiddenMetadata(bytes("%PDF-1.4 /Author (Efe)")), ["an author name"]);
  assert.equal(formatOf(bytes("ftypheic")), null);
  assert.equal(hiddenMetadata(bytes("....ftypheic")).length, 1);
});

test("a damaged JPEG is reported, not passed", () => {
  const broken = jpeg(exifGps).subarray(0, 30);
  assert.equal(hiddenMetadata(broken).length, 1);
});

test("stripping removes every block and leaves the picture bytes", () => {
  const dirty = jpeg(exifGps, xmp, seg(0xfe, bytes("c")));
  const clean = stripMetadata(dirty)!;
  assert.deepEqual(hiddenMetadata(clean), []);
  assert.deepEqual([...clean], [...jpeg()]);
  const p = stripMetadata(png(chunk("eXIf", "II*\0"), chunk("tEXt", "a\0b")))!;
  assert.deepEqual([...p], [...png()]);
  assert.equal(stripMetadata(bytes("%PDF-1.4")), null);
});

test("the evidence the site already publishes is clean", (t) => {
  const dir = path.join(import.meta.dirname, "..", "..", "Sapling Network", "sapling-v6", "evidence");
  if (!fs.existsSync(dir)) return t.skip(`site evidence folder not found at ${dir}`);
  const files = fs.readdirSync(dir).filter((f) => /^[0-9a-f]{64}\./.test(f));
  assert.ok(files.length > 0, "no evidence files to check");
  for (const f of files) assert.deepEqual(hiddenMetadata(fs.readFileSync(path.join(dir, f))), [], f);
});
