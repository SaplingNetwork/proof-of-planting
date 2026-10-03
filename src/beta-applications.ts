/**
 * Closed beta applications from Discord's /apply form
 * (Sapling Network/sapling-v6/functions/api/discord.js), as the desk reads
 * them from the private #beta-applications channel.
 *
 * Each message carries the application as a JSON block. It is read back
 * strictly — a message that does not parse is skipped and counted, never
 * half-read — and only the latest application of each Discord user counts
 * ("applying again replaces this application").
 *
 * Accepting puts the applicant on the testers list (src/beta.ts) with the
 * wallet and Discord id from the application itself, never from what the
 * desk page sends: the page says who, the channel says what. The e-mail is
 * not copied into the testers file; it stays in the channel, from where the
 * desk lists it for the Google Play testers list.
 *
 * Pure: no network, no files.
 */
import { CLOSED_TO_ALL } from "./eligibility.ts";
import type { BetaFile } from "./beta.ts";

export const APPLICATION_SCHEMA = "sapling/beta-application/v1";

export interface Application {
  schema: typeof APPLICATION_SCHEMA;
  at: string;
  discord: { id: string; name: string };
  email: string;
  wallet: string;
  country: string;
  phone: string;
}

const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DISCORD_ID = /^\d{15,21}$/;

/** The application in a channel message, or null if the message is not one. */
export function parseApplicationMessage(content: string): Application | null {
  const m = /```json\n(.+)\n```/s.exec(content ?? "");
  if (!m) return null;
  let a: Partial<Application>;
  try {
    a = JSON.parse(m[1]);
  } catch {
    return null;
  }
  if (a?.schema !== APPLICATION_SCHEMA) return null;
  if (!a.discord || !DISCORD_ID.test(String(a.discord.id)) || typeof a.discord.name !== "string") return null;
  if (typeof a.email !== "string" || !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(a.email)) return null;
  if (typeof a.wallet !== "string" || !WALLET.test(a.wallet)) return null;
  if (typeof a.country !== "string" || !/^[A-Z]{2}$/.test(a.country)) return null;
  if (typeof a.at !== "string" || Number.isNaN(Date.parse(a.at))) return null;
  return { schema: APPLICATION_SCHEMA, at: a.at, discord: { id: a.discord.id, name: a.discord.name.slice(0, 80) }, email: a.email, wallet: a.wallet, country: a.country, phone: String(a.phone ?? "").slice(0, 60) };
}

/** The latest application per Discord user, newest first, and how many messages could not be read. */
export function latestApplications(contents: readonly string[]): { applications: Application[]; unreadable: number } {
  const byUser = new Map<string, Application>();
  let unreadable = 0;
  for (const c of contents) {
    const a = parseApplicationMessage(c);
    if (!a) {
      unreadable++;
      continue;
    }
    const seen = byUser.get(a.discord.id);
    if (!seen || Date.parse(a.at) > Date.parse(seen.at)) byUser.set(a.discord.id, a);
  }
  return { applications: [...byUser.values()].sort((x, y) => Date.parse(y.at) - Date.parse(x.at)), unreadable };
}

export type ApplicationStatus = "tester" | "declined" | "wallet-taken" | "closed-country" | "new";

export function applicationStatus(a: Application, file: BetaFile): ApplicationStatus {
  if (file.testers.some((t) => t.discord === a.discord.id)) return "tester";
  if ((file.declined ?? []).some((d) => d.discord === a.discord.id)) return "declined";
  if (CLOSED_TO_ALL.includes(a.country)) return "closed-country";
  if (file.testers.some((t) => t.wallet === a.wallet)) return "wallet-taken";
  return "new";
}

/** The testers file with the applicant added. Throws when the application cannot be accepted. */
export function accept(file: BetaFile, a: Application, today: string): BetaFile {
  const status = applicationStatus(a, file);
  if (status === "tester") throw new Error(`${a.discord.name} is already on the list`);
  if (status === "closed-country") throw new Error(`the beta is closed in ${a.country}`);
  if (status === "wallet-taken") throw new Error(`the wallet ${a.wallet} is already on the list — one person, one wallet`);
  // A Discord display name can repeat; the list's handles cannot.
  const taken = new Set(file.testers.map((t) => t.handle));
  const handle = taken.has(a.discord.name) ? `${a.discord.name} #${a.discord.id.slice(-4)}` : a.discord.name;
  return {
    ...file,
    testers: [...file.testers, { handle, discord: a.discord.id, wallet: a.wallet, joined: today }],
    declined: (file.declined ?? []).filter((d) => d.discord !== a.discord.id),
  };
}

export function decline(file: BetaFile, discordId: string, today: string, reason?: string): BetaFile {
  if (file.testers.some((t) => t.discord === discordId)) throw new Error("already a tester: remove them from the list instead");
  const rest = (file.declined ?? []).filter((d) => d.discord !== discordId);
  return { ...file, declined: [...rest, { discord: discordId, at: today, ...(reason ? { reason: reason.slice(0, 200) } : {}) }] };
}
