/**
 * Forest badges — one soulbound asset per milestone reached.
 *
 * A thousand trees is a thousand certificates, and that is deliberate:
 * Section 9.4 promises one per tree, and Section 9.3 ties each one's yield
 * to what that specific tree cost. Collapsing them into a single token
 * would break both. Wallets already group them by collection, so the clutter
 * is a display problem that display has solved.
 *
 * What was missing is recognition — something that says "this wallet has
 * funded a thousand verified trees" in one glance. That is what a badge is,
 * and the word *badge* is chosen carefully: it certifies a fact, and it is
 * worth nothing on its own.
 *
 * WHY IT IS EARNED FROM TWO NUMBERS, NOT ONE
 * ------------------------------------------
 * The obvious rule is "count the certificates in the wallet". It is wrong:
 * certificates can be transferred, so anyone could buy a thousand of them
 * and claim a milestone they never funded. The opposite rule — count what
 * the wallet paid for — is also wrong, because payment is not planting and
 * this project counts nothing before it is evidenced.
 *
 * So a badge is earned by the smaller of the two: trees this wallet paid
 * for on-chain, and certificates it currently holds. Buying certificates
 * earns nothing, because nothing was funded. Funding and then selling the
 * certificates earns nothing either, because the proof is gone. Both halves
 * have to be true at once, which is the only reading under which the badge
 * states something true.
 *
 * THE BADGE ITSELF IS NOT TRANSFERABLE
 * ------------------------------------
 * A badge that says "you funded a thousand trees" must not be purchasable,
 * or it lies the moment it changes hands. There is also no reason to want
 * one: it carries no yield, no claim and no redemption. See mint-badges.ts
 * for how that is enforced on-chain.
 */

export interface Tier {
  /** Certificates needed, inclusive. */
  trees: number;
  /** Shown in the wallet. */
  name: string;
  /** Machine-readable, used in filenames and attributes. */
  id: string;
}

/**
 * Deliberately not called "Grove": Section 8.1 already uses *First Grove*
 * for the project's first 1,000 trees, and reusing it for a personal
 * milestone would make two different things share a name.
 *
 * The names describe a number of trees and nothing else. A badge for newly
 * planted saplings must not imply an established woodland, so nothing here
 * claims age, canopy or habitat — those take decades we have not had yet.
 */
export const TIERS: readonly Tier[] = [
  { trees: 10, name: "Copse", id: "copse" },
  { trees: 100, name: "Woodland", id: "woodland" },
  { trees: 1000, name: "Forest", id: "forest" },
];

/**
 * Trees that count towards a badge: funded *and* still evidenced.
 *
 * Returns 0 rather than throwing on nonsense input — this runs over chain
 * data in a loop, and one odd wallet should not stop a whole run.
 */
export function qualifyingTrees(fundedTrees: number, certificatesHeld: number): number {
  if (!Number.isFinite(fundedTrees) || !Number.isFinite(certificatesHeld)) return 0;
  return Math.max(0, Math.min(Math.floor(fundedTrees), Math.floor(certificatesHeld)));
}

/** Every tier a count has reached, lowest first. Milestones accumulate. */
export function tiersEarned(qualifying: number): Tier[] {
  return TIERS.filter((t) => qualifying >= t.trees);
}

/**
 * What still needs minting: earned minus already held.
 *
 * Derived from the chain rather than from a record of past runs, so running
 * the script twice mints nothing the second time. This is the same shape as
 * fulfill-orders' `owed = ordered − held`, and for the same reason: a
 * mint that cannot be undone must not depend on remembering.
 */
export function tiersOwed(qualifying: number, heldTierIds: readonly string[]): Tier[] {
  const held = new Set(heldTierIds);
  return tiersEarned(qualifying).filter((t) => !held.has(t.id));
}

export function badgeFilename(tierId: string): string {
  return `${tierId}.json`;
}

export function badgeUri(tierId: string, site: string): string {
  return `${site}/badges/${badgeFilename(tierId)}`;
}

export interface BadgeMetadata {
  name: string;
  symbol: string;
  description: string;
  image: string;
  external_url: string;
  attributes: { trait_type: string; value: string }[];
  properties: { category: string; files: { uri: string; type: string }[] };
}

/**
 * One file per tier, not per holder. Everyone who reaches a thousand trees
 * gets the same document; what differs between two holders is the wallet
 * that owns it, which is already on-chain.
 *
 * That means the file cannot state a holder's exact tree count — it would be
 * wrong for everyone else at the same tier. It states the threshold, which
 * is the thing the badge actually certifies.
 */
export function badgeMetadata(tier: Tier, site: string): BadgeMetadata {
  const image = `${site}/badges/${tier.id}.png`;
  return {
    name: `Sapling ${tier.name}`,
    symbol: "SAPB",
    description:
      `Awarded to a wallet that has funded at least ${tier.trees.toLocaleString("en-US")} ` +
      `trees and holds a Sapling Network certificate for each of them. ` +
      `Every certificate was issued only after the planting was evidenced and the batch ` +
      `record anchored on Solana. ` +
      `This badge is a record of what was funded — it is not a carbon credit, it carries ` +
      `no yield or claim on the treasury, and it cannot be transferred.`,
    image,
    external_url: `${site}/plant/`,
    attributes: [
      { trait_type: "Milestone", value: tier.name },
      { trait_type: "Trees funded", value: `${tier.trees} or more` },
      { trait_type: "Transferable", value: "No" },
    ],
    properties: { category: "image", files: [{ uri: image, type: "image/png" }] },
  };
}
