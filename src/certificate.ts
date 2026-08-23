/**
 * Tree certificates.
 *
 * One compressed NFT per tree, minted to whoever funded it. The certificate is
 * not the proof — the batch record is. What the certificate does is carry the
 * batch's canonical hash, so that a holder can check their tree against the
 * chain without having to trust the URI the metadata points at.
 *
 * That distinction is the whole design. A certificate whose only content is a
 * link is worth exactly as much as the person hosting the link. A certificate
 * carrying the hash stays verifiable even if the host disappears or the file is
 * quietly edited: re-derive the hash from whatever the URI now serves, compare,
 * and a mismatch is visible.
 */
import { recordHash } from "./hash.ts";
import { assertValid, type BatchRecord } from "./schema.ts";

/** Metaplex attribute pair, as it appears in off-chain NFT metadata. */
export interface Attribute {
  trait_type: string;
  value: string;
}

export interface CertificateMetadata {
  name: string;
  symbol: string;
  description: string;
  /** Where the batch record can currently be fetched. */
  external_url: string;
  attributes: Attribute[];
}

export const SYMBOL = "SAPLING" as const;

/** Certificates are numbered from 1 — there is no tree zero in a field. */
export function certificateName(batchId: string, treeNumber: number): string {
  return `${batchId} · Tree ${treeNumber}`;
}

/**
 * Build the metadata for one tree's certificate.
 *
 * `recordUri` is where the batch record JSON is published. It is recorded for
 * convenience, never for trust: the hash in the attributes is what a verifier
 * compares against.
 */
export function buildCertificate(
  record: BatchRecord,
  treeNumber: number,
  recordUri: string,
): CertificateMetadata {
  assertValid(record);

  if (!Number.isInteger(treeNumber) || treeNumber < 1) {
    throw new RangeError(`treeNumber must be a positive integer, got ${treeNumber}`);
  }
  if (treeNumber > record.treeCount) {
    throw new RangeError(
      `treeNumber ${treeNumber} exceeds the batch's ${record.treeCount} trees`,
    );
  }
  if (!recordUri.trim()) {
    throw new TypeError("recordUri is required — a certificate must say where its record lives");
  }

  const hash = recordHash(record);
  const { lat, lon, precision } = record.location;

  const attributes: Attribute[] = [
    { trait_type: "Batch", value: record.batchId },
    { trait_type: "Tree", value: `${treeNumber} of ${record.treeCount}` },
    { trait_type: "Species", value: record.species },
    { trait_type: "Planted", value: record.plantedAt },
    // Coordinates are stated at the precision the record claims, so a
    // site-level coordinate is never mistaken for this tree's own position.
    { trait_type: "Location", value: `${lat}, ${lon}` },
    { trait_type: "Location precision", value: precision },
    { trait_type: "Record hash", value: hash },
  ];

  const planter = record.partners.find((p) => p.role === "planting");
  if (planter) attributes.push({ trait_type: "Planted by", value: planter.name });

  return {
    name: certificateName(record.batchId, treeNumber),
    symbol: SYMBOL,
    description:
      `One tree from batch ${record.batchId}, planted ${record.plantedAt}. ` +
      `The batch record's canonical hash is recorded in this certificate's ` +
      `attributes; re-derive it from the published record to verify that ` +
      `neither has changed.`,
    external_url: recordUri,
    attributes,
  };
}

/** Every certificate for a batch, in order. */
export function buildAllCertificates(
  record: BatchRecord,
  recordUri: string,
): CertificateMetadata[] {
  assertValid(record);
  return Array.from({ length: record.treeCount }, (_, i) =>
    buildCertificate(record, i + 1, recordUri),
  );
}

/**
 * Check a certificate against a batch record.
 *
 * This is the verifier's side: given a certificate pulled off-chain and a
 * record fetched from wherever it is published, does the certificate actually
 * belong to that record and has the record changed since it was issued?
 */
export function verifyCertificate(
  certificate: CertificateMetadata,
  record: BatchRecord,
): { ok: boolean; problems: string[] } {
  const problems: string[] = [];

  const stated = certificate.attributes.find((a) => a.trait_type === "Record hash")?.value;
  if (!stated) {
    problems.push("certificate carries no record hash");
  } else {
    const actual = recordHash(record);
    if (stated !== actual) {
      problems.push(
        `record hash does not match: certificate says ${stated}, record derives ${actual}`,
      );
    }
  }

  const batch = certificate.attributes.find((a) => a.trait_type === "Batch")?.value;
  if (batch !== record.batchId) {
    problems.push(`batch id does not match: certificate says ${batch}, record is ${record.batchId}`);
  }

  return { ok: problems.length === 0, problems };
}
