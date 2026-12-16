/**
 * Closed beta applications, as the desk reads them from the private
 * #beta-applications channel. Two forms post there in the same shape:
 *
 *   Discord's /apply (Sapling Network/sapling-v6/functions/api/discord.js):
 *     carries the applicant's Discord id and name; accepting also gives the
 *     Beta Tester role.
 *   the web form, sapling.network/apply (functions/api/apply.js), for people
 *     who cannot reach Discord (blocked in Turkey since October 2024):
 *     carries a name the applicant chose and `source: "web"`, no Discord
 *     account. Accepting puts them on the list; the team writes to them by
 *     e-mail instead of the #beta channel.
 *
 * Each message carries the application as a JSON block. It is read back
 * strictly — a message that does not parse is skipped and counted, never
 * half-read — and only the latest application of each applicant counts
 * ("applying again replaces this application"). An applicant is their
 * Discord id, or for the web form their wallet (see applicantKey).
 *
 * Accepting puts the applicant on the testers list (src/beta.ts) with the
 * wallet and Discord id from the application itself, never from what the
 * desk page sends: the page says who, the channel says what. The e-mail is
 * not copied into the testers file; it stays in the channel, from where the
 * desk lists it for the Google Play testers list.
 *
 * A web application is only as good as its wallet's signature (K14): the
 * applicant is known by their wallet, so without it anyone could apply again
 * with someone else's wallet and their own e-mail. /api/apply checks the
 * signature before posting; the desk checks it again here, with the verifier
 * it is given, and an application without a good one can be seen but not
 * accepted ("unproven"). Applications sent before 16 December 2026 carry no
 * signature: those people are asked to apply again.
 *
 * Pure: no network, no files. The signature check is passed in.
 */
import { CLOSED_TO_ALL } from "./eligibility.ts";
import type { BetaFile } from "./beta.ts";

export const APPLICATION_SCHEMA = "sapling/beta-application/v1";

export interface Application {
  schema: typeof APPLICATION_SCHEMA;
  at: string;
  /** Present for Discord's /apply. */
  discord?: { id: string; name: string };
  /** Present for the web form. */
  web?: { name: string };
  /** The web form's wallet signature of applicationSignMessage(), as posted. */
  proof?: { issued: string; signature: string };
  /** Set when read: whether `proof` verifies for this wallet and e-mail. Discord applications: true (no wallet proof is asked there). */
  proven: boolean;
  email: string;
  wallet: string;
  country: string;
  phone: string;
}

const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DISCORD_ID = /^\d{15,21}$/;
const WEB_KEY = "web:";

/** What the web form has the wallet sign. The same text is built in Sapling Network/sapling-v6/functions/api/apply.js. */
export function applicationSignMessage(wallet: string, email: string, issued: string): string {
  return [
    "Sapling Network — closed beta application",
    "",
    `wallet: ${wallet}`,
    `email: ${email}`,
    `issued: ${issued}`,
    "",
    "This signature does not move funds. It confirms that this wallet applies with this e-mail.",
  ].join("\n");
}

/** A synchronous ed25519 check: wallet and signature in base58. */
export type WalletVerifier = (wallet: string, message: Uint8Array, signature: string) => boolean;

/** Who the application is from, for "the latest one counts" and for the desk's buttons. */
export function applicantKey(a: Application): string {
  return a.discord ? a.discord.id : WEB_KEY + a.wallet;
}

/** The name the desk shows. */
export function applicantName(a: Application): string {
  return a.discord ? a.discord.name : `${a.web!.name} (web)`;
}

/** The application in a channel message, or null if the message is not one. */
export function parseApplicationMessage(content: string, verify?: WalletVerifier): Application | null {
  const m = /```json\n(.+)\n```/s.exec(content ?? "");
  if (!m) return null;
  let a: Partial<Application> & { source?: string };
  try {
    a = JSON.parse(m[1]);
  } catch {
    return null;
  }
  if (a?.schema !== APPLICATION_SCHEMA) return null;
  const fromDiscord = !!a.discord && DISCORD_ID.test(String(a.discord.id)) && typeof a.discord.name === "string";
  const fromWeb = !a.discord && a.source === "web" && typeof a.web?.name === "string" && a.web.name.trim().length >= 2;
  if (!fromDiscord && !fromWeb) return null;
  if (typeof a.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a.email)) return null;
  if (typeof a.wallet !== "string" || !WALLET.test(a.wallet)) return null;
  if (typeof a.country !== "string" || !/^[A-Z]{2}$/.test(a.country)) return null;
  if (typeof a.at !== "string" || Number.isNaN(Date.parse(a.at))) return null;
  const who = fromDiscord
    ? { discord: { id: a.discord!.id, name: a.discord!.name.slice(0, 80) } }
    : { web: { name: a.web!.name.trim().slice(0, 60) } };
  const p = a.proof;
  const proof = fromWeb && p && typeof p.issued === "string" && typeof p.signature === "string" ? { issued: p.issued, signature: p.signature } : undefined;
  let proven = fromDiscord;
  if (proof && verify) {
    try {
      proven = verify(a.wallet, new TextEncoder().encode(applicationSignMessage(a.wallet, a.email, proof.issued)), proof.signature);
    } catch {
      proven = false;
    }
  }
  return {
    schema: APPLICATION_SCHEMA, at: a.at, ...who, ...(proof ? { proof } : {}), proven,
    email: a.email, wallet: a.wallet, country: a.country, phone: String(a.phone ?? "").slice(0, 60),
  };
}

/** The latest application per applicant, newest first, and how many messages could not be read. */
export function latestApplications(contents: readonly string[], verify?: WalletVerifier): { applications: Application[]; unreadable: number } {
  const byUser = new Map<string, Application>();
  let unreadable = 0;
  for (const c of contents) {
    const a = parseApplicationMessage(c, verify);
    if (!a) {
      unreadable++;
      continue;
    }
    const seen = byUser.get(applicantKey(a));
    if (!seen || Date.parse(a.at) > Date.parse(seen.at)) byUser.set(applicantKey(a), a);
  }
  return { applications: [...byUser.values()].sort((x, y) => Date.parse(y.at) - Date.parse(x.at)), unreadable };
}

export type ApplicationStatus = "tester" | "declined" | "wallet-taken" | "closed-country" | "unproven" | "new";

export function applicationStatus(a: Application, file: BetaFile): ApplicationStatus {
  if (a.discord) {
    if (file.testers.some((t) => t.discord === a.discord!.id)) return "tester";
    if ((file.declined ?? []).some((d) => d.discord === a.discord!.id)) return "declined";
  } else {
    // A web applicant is their wallet: on the list without a Discord id means accepted from the web.
    if (file.testers.some((t) => t.wallet === a.wallet && t.discord == null)) return "tester";
    if ((file.declined ?? []).some((d) => d.discord == null && d.wallet === a.wallet)) return "declined";
  }
  if (CLOSED_TO_ALL.includes(a.country)) return "closed-country";
  if (file.testers.some((t) => t.wallet === a.wallet)) return "wallet-taken";
  if (!a.proven) return "unproven";
  return "new";
}

/** The testers file with the applicant added. Throws when the application cannot be accepted. */
export function accept(file: BetaFile, a: Application, today: string): BetaFile {
  const status = applicationStatus(a, file);
  const name = a.discord ? a.discord.name : a.web!.name;
  if (status === "tester") throw new Error(`${name} is already on the list`);
  if (status === "closed-country") throw new Error(`the beta is closed in ${a.country}`);
  if (status === "wallet-taken") throw new Error(`the wallet ${a.wallet} is already on the list — one person, one wallet`);
  if (status === "unproven") throw new Error(`${name}'s wallet did not sign this application: ask them to apply again at sapling.network/apply`);
  // A display name can repeat; the list's handles cannot.
  const taken = new Set(file.testers.map((t) => t.handle));
  const tail = a.discord ? a.discord.id.slice(-4) : a.wallet.slice(-4);
  const handle = taken.has(name) ? `${name} #${tail}` : name;
  return {
    ...file,
    testers: [...file.testers, { handle, ...(a.discord ? { discord: a.discord.id } : {}), wallet: a.wallet, joined: today }],
    declined: (file.declined ?? []).filter((d) => (a.discord ? d.discord !== a.discord.id : !(d.discord == null && d.wallet === a.wallet))),
  };
}

/** Turns an applicant down by their key (applicantKey): a Discord id, or "web:" + wallet. */
export function decline(file: BetaFile, key: string, today: string, reason?: string): BetaFile {
  const web = key.startsWith(WEB_KEY);
  const wallet = web ? key.slice(WEB_KEY.length) : "";
  if (web ? !WALLET.test(wallet) : !DISCORD_ID.test(key)) throw new Error("that is not an applicant");
  if (file.testers.some((t) => (web ? t.wallet === wallet && t.discord == null : t.discord === key)))
    throw new Error("already a tester: remove them from the list instead");
  const same = (d: { discord?: string; wallet?: string }) => (web ? d.discord == null && d.wallet === wallet : d.discord === key);
  const rest = (file.declined ?? []).filter((d) => !same(d));
  const who = web ? { wallet } : { discord: key };
  return { ...file, declined: [...rest, { ...who, at: today, ...(reason ? { reason: reason.slice(0, 200) } : {}) }] };
}
