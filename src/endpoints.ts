/**
 * Where the scripts talk to the chain, and what happens when nobody said.
 *
 * WHY NOT A DEFAULT
 * -----------------
 * These three scripts each carried the same Helius URL as a fallback, key and
 * all. The key was also in three published pages, so it was public; once it is
 * rotated the fallback here becomes a dead endpoint that every script would
 * quietly reach for. The failure would arrive as "0 transactions" — a batch
 * that looks fulfilled because nothing could be read.
 *
 * So there is no default. An unset DAS_URL stops the run and says so, which is
 * the difference between "there were no orders" and "I could not look".
 *
 *   RPC_URL   ordinary Solana calls. Falls back to the public devnet node,
 *             which is keyless and fine for reads.
 *   DAS_URL   compressed-NFT reads. No public node implements these, so this
 *             one has to be provided and cannot be guessed.
 */

/** Keyless, browser-safe, and adequate for ordinary reads. */
export const PUBLIC_DEVNET = "https://api.devnet.solana.com";

/** Keyless mainnet endpoint that answers browsers; api.mainnet-beta 403s them. */
export const PUBLIC_MAINNET = "https://solana-rpc.publicnode.com";

export function rpcUrl(fallback: string = PUBLIC_DEVNET): string {
  return process.env.RPC_URL ?? fallback;
}

export class MissingEndpoint extends Error {
  constructor(name: string, what: string) {
    super(
      `${name} is not set.\n\n` +
      `  ${what}\n\n` +
      `  No default is used here on purpose. This held a Helius URL with its key\n` +
      `  in the source, that key was public on the website, and once it is rotated\n` +
      `  a fallback would point at a dead endpoint — which reads as "nothing found"\n` +
      `  rather than as an error.\n\n` +
      `  Set it for this run:\n` +
      `    ${name}="https://devnet.helius-rpc.com/?api-key=<key>" npm run <script>\n`,
    );
    this.name = "MissingEndpoint";
  }
}

/**
 * The Digital Asset Standard endpoint, or a stop.
 *
 * Throws rather than returning null: every caller needs it to do its job, and
 * a caller that carried on without it would report an empty result as a fact.
 */
export function dasUrl(): string {
  const url = process.env.DAS_URL;
  if (!url) {
    throw new MissingEndpoint(
      "DAS_URL",
      "Reading compressed NFTs needs a Digital Asset Standard endpoint; " +
      "no public node implements it.",
    );
  }
  return url;
}
