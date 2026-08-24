/**
 * Where published things live.
 *
 * Kept apart from metadata.ts because building metadata needs the record hash,
 * and hashing needs Node's crypto — while working out a URL needs neither.
 * The operator panel mints from the browser and has to produce byte-identical
 * names to the scripts; splitting these out is what lets it share the code
 * instead of copying it.
 */
export const SITE = "https://sapling.network";

/**
 * Filename for a batch at a given unit price.
 *
 * The price goes in as whole cents: a dot in a filename is legal but invites
 * the kind of truncation that silently serves the wrong file.
 */
export function metadataFilename(batchId: string, unitUsd: number): string {
  return `${batchId}-p${Math.round(unitUsd * 100)}.json`;
}

export function metadataUri(batchId: string, unitUsd: number, site = SITE): string {
  return `${site}/certificates/${metadataFilename(batchId, unitUsd)}`;
}

/** Where the batch record itself is published, for verification. */
export function recordUri(batchId: string, site = SITE): string {
  return `${site}/records/${batchId}.json`;
}

/** Certificates are numbered from 1 — there is no tree zero in a field. */
export function certificateName(batchId: string, treeNumber: number): string {
  return `${batchId} · Tree ${treeNumber}`;
}
