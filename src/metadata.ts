/**
 * Off-chain metadata — the file a wallet actually reads.
 *
 * Two different documents have been getting conflated, and the certificates
 * minted so far show what happens when they are:
 *
 *   the batch record       our schema, the thing being verified
 *   token metadata         Metaplex's schema, the thing wallets display
 *
 * Minting pointed the token URI at the batch record, so wallets fetched a
 * file in a format they do not understand — and in fact a URL that was not
 * published at all. The certificates came out nameless and blank. This
 * module produces the second document from the first.
 *
 * ONE FILE PER BATCH AND PRICE
 * ----------------------------
 * Every tree in a batch shares its species, place, date, photograph and
 * record hash. The only thing that differs between two buyers is what they
 * paid, which Section 9.3 needs on the certificate. So the file is keyed by
 * batch *and* unit price — normally one file per batch, occasionally two,
 * never one per tree. Ten thousand trees do not need ten thousand files.
 *
 * The per-tree identity lives on-chain in the name ("… · Tree 7"), which is
 * what wallets show anyway.
 */
import { recordHash } from "./hash.ts";
import { assertValid, type BatchRecord } from "./schema.ts";
import { SYMBOL, type Attribute, type Purchase } from "./certificate.ts";

export interface TokenMetadata {
  name: string;
  symbol: string;
  description: string;
  /** Shown as the certificate's picture. */
  image: string;
  /** Where a holder goes to check the claim. */
  external_url: string;
  attributes: Attribute[];
  properties: {
    category: string;
    files: { uri: string; type: string }[];
  };
}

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

export function buildTokenMetadata(
  record: BatchRecord,
  purchase: Purchase,
  site = SITE,
): TokenMetadata {
  assertValid(record);

  const hash = recordHash(record);
  const { lat, lon, precision } = record.location;
  const sapn = purchase.usd / purchase.sapnPriceUsd;

  /* The first photograph in the evidence is the certificate's picture. It is
     already hashed into the record, so the image a holder sees is the same
     image the verification covers — not a stock illustration chosen later. */
  const photo = record.evidence.find((e) => e.type === "photo");

  const attributes: Attribute[] = [
    { trait_type: "Batch", value: record.batchId },
    { trait_type: "Species", value: record.species },
    { trait_type: "Planted", value: record.plantedAt },
    { trait_type: "Location", value: `${lat}, ${lon}` },
    { trait_type: "Location precision", value: precision },
    { trait_type: "Trees in batch", value: String(record.treeCount) },
    { trait_type: "Record hash", value: hash },
    { trait_type: "Paid (USD)", value: purchase.usd.toFixed(2) },
    { trait_type: "SAPN equivalent", value: String(Math.round(sapn * 100) / 100) },
    { trait_type: "Reference price", value: purchase.reference },
  ];

  const planter = record.partners.find((p) => p.role === "planting");
  if (planter) attributes.push({ trait_type: "Planted by", value: planter.name });

  return {
    name: record.batchId,
    symbol: SYMBOL,
    description:
      `One tree from batch ${record.batchId}, planted ${record.plantedAt} ` +
      `at ${lat}, ${lon} (${precision} precision). ` +
      `The batch record's canonical hash is ${hash}; re-derive it from the ` +
      `published record to confirm that neither the record nor this ` +
      `certificate has changed since it was issued. ` +
      `This is a record of a funded planting, not a carbon credit.`,
    image: photo ? photo.uri : `${site}/og.png`,
    /* Points at a page that exists. A certificate whose "check this" link
       returns 404 is worse than one with no link, and /verify has not been
       built yet — this moves there when it has. */
    external_url: `${site}/plant/?batch=${encodeURIComponent(record.batchId)}`,
    attributes,
    properties: {
      category: "image",
      files: photo ? [{ uri: photo.uri, type: "image/jpeg" }] : [],
    },
  };
}

/**
 * The collection's own metadata — the folder label, not a certificate.
 *
 * Wallets read this for the group's name and picture. It is deliberately
 * thin: everything that needs to be verifiable lives on the certificates
 * inside, and nothing here should look like a claim about any of them.
 */
export function buildCollectionMetadata(site = SITE): TokenMetadata {
  return {
    name: "Sapling Network",
    symbol: SYMBOL,
    description:
      "Each certificate in this collection records one funded tree planting: " +
      "where it happened, when, who planted it, and the hash of the evidence " +
      "published alongside it. Re-derive that hash from the published record " +
      "to confirm nothing has changed since it was issued. " +
      "These are records of funded plantings, not carbon credits.",
    image: `${site}/og.png`,
    external_url: `${site}/plant/`,
    attributes: [],
    properties: { category: "image", files: [{ uri: `${site}/og.png`, type: "image/png" }] },
  };
}
