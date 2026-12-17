/**
 * Who may receive SAPN rewards, decided once at identity verification and
 * recorded on chain as a Solana Attestation Service (SAS) attestation.
 *
 * TWO KINDS OF REWARD, TWO ANSWERS (founder's decision, 3 October 2026)
 * ---------------------------------------------------------------------
 *   work     — for planting and monitoring: payment for the person's own
 *              effort (the SEC/CFTC March 2026 interpretation treats rewards
 *              for one's own services differently from rewards for buying).
 *   holding  — tied to a purchase or to staking: the kind that looks like an
 *              investment, so it is closed in more places.
 *
 * Both are closed to the United States, to Turkey and to comprehensively
 * sanctioned jurisdictions. Turkey is closed to every crypto-asset activity of
 * the project (founder's decision, 17 December 2026): no SAPN of any kind, no
 * crypto payments, no token sale. Everyone must be 18 or older, and a
 * sanctions or PEP hit at the KYC provider closes both.
 *
 * WHAT GOES ON CHAIN
 * ------------------
 * Only the answer: two booleans and the rules version, under our credential,
 * with an expiry one year out. No country, no birth date, no name — those stay
 * with the KYC provider. The attestation's nonce is the wallet, so anyone can
 * look up a wallet's standing, and nobody can learn more than the answer.
 *
 * Occupied regions (Crimea, Donetsk, Luhansk) cannot be told from a country
 * code alone; the provider's address check must flag them as a sanctions hit.
 */

export const RULES_VERSION = 1;

/**
 * Keys allowed to sign attestations for our credential, per network. A reward
 * distributor trusts these and nothing else. Mainnet is empty until the KYC
 * provider is connected and the issuer key is created for it.
 */
export const ISSUERS: Record<"devnet" | "mainnet", readonly string[]> = {
  devnet: ["DZnpyrsmVJhYrjDB4mHSgM9ydJyDYT8ZRnmFftryjENs"],
  mainnet: [],
};
export const VALID_DAYS = 365;
export const MIN_AGE = 18;

/** The United States, Turkey and the comprehensively sanctioned (OFAC/EU/UN): no rewards of any kind. */
export const CLOSED_TO_ALL: readonly string[] = ["US", "TR", "CU", "IR", "KP", "SY"];
/** Additionally closed to purchase-linked and staking rewards (none today: Turkey is now closed to all). */
export const CLOSED_TO_HOLDING: readonly string[] = [];

/** SAS names: the credential (issuer) and the schema this attestation follows. */
export const CREDENTIAL_NAME = "sapling-rewards";
export const SCHEMA_NAME = "reward-eligibility";
export const SCHEMA_VERSION = 1;
/** SAS compact layout: work bool (10), holding bool (10), rules u8 (0). */
export const SCHEMA_LAYOUT = [10, 10, 0] as const;
export const SCHEMA_FIELDS = ["work", "holding", "rules"] as const;

export interface Review {
  /** ISO 3166-1 alpha-2 country of the verified document or residence. */
  country: string;
  /** YYYY-MM-DD */
  birthDate: string;
  /** Sanctions, PEP or adverse-media hit reported by the KYC provider. */
  screeningHit: boolean;
  /** Unix seconds when the provider approved the person. */
  approvedAt: number;
}

export interface Eligibility {
  work: boolean;
  holding: boolean;
  rules: number;
  /** Unix seconds; the attestation stops counting after this. */
  expiry: number;
  /** Why something is closed, for the person and the operator. Never written on chain. */
  reasons: string[];
}

function age(birthDate: string, at: number): number {
  const b = new Date(`${birthDate}T00:00:00Z`);
  const now = new Date(at * 1000);
  let years = now.getUTCFullYear() - b.getUTCFullYear();
  if (now.getUTCMonth() < b.getUTCMonth() || (now.getUTCMonth() === b.getUTCMonth() && now.getUTCDate() < b.getUTCDate())) years--;
  return years;
}

export function decide(r: Review): Eligibility {
  const reasons: string[] = [];
  const country = r.country.trim().toUpperCase();
  let work = true;
  let holding = true;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(r.birthDate) || Number.isNaN(Date.parse(r.birthDate))) {
    work = holding = false;
    reasons.push("no readable date of birth");
  } else if (age(r.birthDate, r.approvedAt) < MIN_AGE) {
    work = holding = false;
    reasons.push(`under ${MIN_AGE}`);
  }
  if (!/^[A-Z]{2}$/.test(country)) {
    work = holding = false;
    reasons.push("no country");
  } else if (CLOSED_TO_ALL.includes(country)) {
    work = holding = false;
    reasons.push(`rewards are not offered in ${country}`);
  } else if (CLOSED_TO_HOLDING.includes(country)) {
    holding = false;
    reasons.push(`purchase and staking rewards are not offered in ${country}`);
  }
  if (r.screeningHit) {
    work = holding = false;
    reasons.push("sanctions or PEP screening hit");
  }
  return { work, holding, rules: RULES_VERSION, expiry: r.approvedAt + VALID_DAYS * 86_400, reasons };
}

export type RewardKind = "work" | "holding";

export interface AttestationView {
  work: boolean;
  holding: boolean;
  rules: number;
  expiry: number;
  /** The signer recorded on the attestation. */
  signer: string;
}

/**
 * Whether a wallet's attestation lets it receive this kind of reward now.
 * `issuers` are the keys allowed to sign for our credential; an attestation
 * signed by anyone else does not count, nor does an expired one or one made
 * under rules newer than this code understands.
 */
export function mayReceive(a: AttestationView | null, kind: RewardKind, now: number, issuers: readonly string[]): boolean {
  if (!a) return false;
  if (!issuers.includes(a.signer)) return false;
  if (!(a.expiry > now)) return false;
  if (a.rules > RULES_VERSION) return false;
  return kind === "work" ? a.work : a.holding;
}
