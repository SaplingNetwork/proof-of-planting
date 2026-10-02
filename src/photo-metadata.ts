/**
 * What a file carries besides its picture, before it is made public.
 *
 * A phone writes the place a photograph was taken into the file itself (EXIF
 * GPS), along with the time and the device. The public record deliberately
 * states one coordinate for a whole site; a photograph with its own GPS tag
 * would hand out the exact spot of a tree, and on Arweave it can never be
 * taken back. So evidence is published only when this finds nothing.
 *
 * Every kind of metadata is refused, not just GPS: an EXIF block also holds
 * the device serial and the owner's name on some cameras, and a text chunk can
 * hold anything. A format this cannot read is refused too — "could not check"
 * must not look like "clean".
 *
 * The fingerprint in a record is taken from the published bytes, so cleaning
 * has to happen before the record is written: stripMetadata() removes the
 * blocks without re-encoding the picture.
 */

const ascii = (b: Uint8Array, at: number, n: number) => String.fromCharCode(...b.subarray(at, at + n));
const startsWith = (b: Uint8Array, at: number, s: string) => ascii(b, at, s.length) === s;

type Span = { start: number; end: number; what: string };

/* --------------------------------------------------------------- JPEG */

function exifHasGps(seg: Uint8Array): boolean {
  // seg starts at "Exif\0\0"; a TIFF header follows
  const t = seg.subarray(6);
  if (t.length < 8) return false;
  const le = t[0] === 0x49;
  const u16 = (o: number) => (le ? t[o] | (t[o + 1] << 8) : (t[o] << 8) | t[o + 1]);
  const u32 = (o: number) => (le ? (t[o] | (t[o + 1] << 8) | (t[o + 2] << 16)) + t[o + 3] * 2 ** 24 : t[o] * 2 ** 24 + ((t[o + 1] << 16) | (t[o + 2] << 8) | t[o + 3]));
  const ifd = u32(4);
  if (ifd + 2 > t.length) return false;
  const n = u16(ifd);
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12;
    if (e + 2 > t.length) break;
    if (u16(e) === 0x8825) return true;
  }
  return false;
}

function jpegSpans(b: Uint8Array): Span[] | string {
  const spans: Span[] = [];
  let i = 2;
  while (i < b.length) {
    if (b[i] !== 0xff) return "the JPEG structure could not be read";
    let m = b[i + 1];
    while (m === 0xff) m = b[++i + 1];
    if (m === 0xda || m === 0xd9) return spans; // image data starts; metadata comes before it
    if (m === 0x01 || (m >= 0xd0 && m <= 0xd7)) {
      i += 2;
      continue;
    }
    if (i + 4 > b.length) return "the JPEG structure could not be read";
    const len = (b[i + 2] << 8) | b[i + 3];
    const seg = b.subarray(i + 4, i + 2 + len);
    const end = i + 2 + len;
    // an empty APP1/COM shell (left behind by tools that stripped EXIF) holds nothing
    if (seg.length === 0) {
      i = end;
      continue;
    }
    if (m === 0xe1 && startsWith(seg, 0, "Exif\0\0")) spans.push({ start: i, end, what: exifHasGps(seg) ? "EXIF with a GPS position" : "EXIF (time, device, possibly position)" });
    else if (m === 0xe1 && startsWith(seg, 0, "http://ns.adobe.com/")) spans.push({ start: i, end, what: "XMP" });
    else if (m === 0xe1) spans.push({ start: i, end, what: "an APP1 block" });
    else if (m === 0xed) spans.push({ start: i, end, what: "IPTC" });
    else if (m === 0xfe) spans.push({ start: i, end, what: "a comment" });
    i = end;
  }
  return "the JPEG ended before its image data";
}

/* ---------------------------------------------------------------- PNG */

const PNG_SIG = "\x89PNG\r\n\x1a\n";

function pngSpans(b: Uint8Array): Span[] | string {
  const spans: Span[] = [];
  let i = 8;
  while (i + 8 <= b.length) {
    const len = b[i] * 2 ** 24 + ((b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]);
    const type = ascii(b, i + 4, 4);
    const end = i + 12 + len;
    if (end > b.length) return "the PNG structure could not be read";
    if (type === "eXIf") spans.push({ start: i, end, what: "EXIF (time, device, possibly position)" });
    else if (type === "tEXt" || type === "zTXt" || type === "iTXt") {
      const data = b.subarray(i + 8, i + 8 + len);
      const key = ascii(data, 0, Math.max(0, data.indexOf(0)));
      spans.push({ start: i, end, what: key === "XML:com.adobe.xmp" ? "XMP" : `a text block (${key || "unnamed"})` });
    }
    if (type === "IEND") return spans;
    i = end;
  }
  return "the PNG ended before its end marker";
}

/* --------------------------------------------------------- WebP, PDF */

function webpFindings(b: Uint8Array): string[] {
  const out: string[] = [];
  let i = 12;
  while (i + 8 <= b.length) {
    const type = ascii(b, i, 4);
    const len = b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] * 2 ** 24);
    if (type === "EXIF") out.push("EXIF (time, device, possibly position)");
    if (type === "XMP ") out.push("XMP");
    i += 8 + len + (len % 2);
  }
  return out;
}

function pdfFindings(b: Uint8Array): string[] {
  const text = new TextDecoder("latin1").decode(b);
  const out: string[] = [];
  if (/<x:xmpmeta|<rdf:RDF/.test(text)) out.push("XMP");
  if (/\/Author\s*\(/.test(text)) out.push("an author name");
  if (/GPS/.test(text)) out.push("a GPS field");
  return out;
}

/* -------------------------------------------------------------- public */

export type Format = "jpeg" | "png" | "webp" | "pdf";

export function formatOf(b: Uint8Array): Format | null {
  if (b[0] === 0xff && b[1] === 0xd8) return "jpeg";
  if (startsWith(b, 0, PNG_SIG)) return "png";
  if (startsWith(b, 0, "RIFF") && startsWith(b, 8, "WEBP")) return "webp";
  if (startsWith(b, 0, "%PDF")) return "pdf";
  return null;
}

/** Everything in the file that is not the picture; empty means it may be published. */
export function hiddenMetadata(b: Uint8Array): string[] {
  const f = formatOf(b);
  if (f === null) return ["a format that cannot be checked (use JPEG, PNG, WebP or PDF)"];
  if (f === "webp") return webpFindings(b);
  if (f === "pdf") return pdfFindings(b);
  const spans = f === "jpeg" ? jpegSpans(b) : pngSpans(b);
  return typeof spans === "string" ? [spans] : spans.map((s) => s.what);
}

/**
 * The same file without its metadata blocks, picture bytes untouched.
 * JPEG and PNG only; anything else is returned as null so the caller says so.
 */
export function stripMetadata(b: Uint8Array): Uint8Array | null {
  const f = formatOf(b);
  if (f !== "jpeg" && f !== "png") return null;
  const spans = f === "jpeg" ? jpegSpans(b) : pngSpans(b);
  if (typeof spans === "string") return null;
  const parts: Uint8Array[] = [];
  let at = 0;
  for (const s of spans) {
    parts.push(b.subarray(at, s.start));
    at = s.end;
  }
  parts.push(b.subarray(at));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}
