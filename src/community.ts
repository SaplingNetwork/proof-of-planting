/**
 * Community: the rank ladder and the field leaderboard (proof-of-planting/community/v1).
 *
 * RANKS (whitepaper 12.1)
 * -----------------------
 * Seed, Sprout and Gardener follow from what a wallet has done; Senior and
 * Elder are held by the wallets the published events file lists under `roles`
 * (12.2: elected, not bought). rankOf() is the single place that decides.
 *
 * LEADERBOARD (12.2, 12.4)
 * ------------------------
 * It counts field contribution — trees a member planted and documented, and
 * batches they verified — and never trees they bought. tally() builds it from
 * capture packages the desk has accepted: a package adds its trees to the
 * wallet that signed it, and one verified batch to the lead who signed it off
 * (a lead signing off their own session verified nothing, so that adds none).
 * Only packages that pass authorize() are counted, so the leaderboard cannot
 * be fed by sessions recorded outside an event.
 *
 * The desk publishes the result as sapling.network/community.json; the app
 * reads it. The whitepaper also mentions points for community contributions;
 * no formula is defined for those, so none is invented here.
 *
 * ONE SOURCE OF TRUTH
 * -------------------
 * Copied byte for byte into the field app (sapling-field/src/core/), like
 * capture.ts and events.ts; test/capture.test.ts fails if the copies differ.
 */
import type { CapturePackage, Hasher } from "./capture.ts";
import { authorize, type EventsFile } from "./events.ts";

export const COMMUNITY_SCHEMA = "proof-of-planting/community/v1" as const;

export type Rank = "seed" | "sprout" | "gardener" | "senior" | "elder";

export interface RankInfo {
  rank: Rank;
  name: string;
  requirement: string;
  privilege: string;
}

/** The ladder as the whitepaper states it (12.1), lowest first. */
export const LADDER: RankInfo[] = [
  { rank: "seed", name: "Seed", requirement: "Join", privilege: "Base access" },
  { rank: "sprout", name: "Sprout", requirement: "5 trees", privilege: "+10% tree-yield bonus" },
  { rank: "gardener", name: "Gardener", requirement: "25 trees and an active staking position", privilege: "Access to the task pool" },
  { rank: "senior", name: "Senior", requirement: "Elected by the community", privilege: "Planting tasks with rewards, governance voting" },
  { rank: "elder", name: "Elder", requirement: "500 trees and sustained contribution", privilege: "Advisory treasury votes, field missions" },
];

export const SPROUT_TREES = 5;
export const GARDENER_TREES = 25;

export interface Standing {
  /** Trees this wallet has funded. */
  trees: number;
  /** Whether it holds an active staking position. */
  staking: boolean;
}

export function rankOf(file: EventsFile | null, wallet: string, s: Standing): Rank {
  if (file?.roles.elder.includes(wallet)) return "elder";
  if (file?.roles.senior.includes(wallet)) return "senior";
  if (s.trees >= GARDENER_TREES && s.staking) return "gardener";
  if (s.trees >= SPROUT_TREES) return "sprout";
  return "seed";
}

/** What stands between this wallet and the next rank, in words, with progress where it is a count. */
export function nextRank(rank: Rank, s: Standing): { next: RankInfo; need: string; progress: number | null } | null {
  const info = (r: Rank) => LADDER.find((x) => x.rank === r)!;
  const left = (target: number) => Math.max(0, target - s.trees);
  switch (rank) {
    case "seed":
      return { next: info("sprout"), need: `${left(SPROUT_TREES)} more ${left(SPROUT_TREES) === 1 ? "tree" : "trees"}`, progress: Math.min(1, s.trees / SPROUT_TREES) };
    case "sprout":
      return {
        next: info("gardener"),
        need: left(GARDENER_TREES) > 0 ? `${left(GARDENER_TREES)} more ${left(GARDENER_TREES) === 1 ? "tree" : "trees"} and an active staking position` : "an active staking position",
        progress: Math.min(1, s.trees / GARDENER_TREES),
      };
    case "gardener":
      return { next: info("senior"), need: "a place in the top 50 of the monthly field leaderboard, then election", progress: null };
    case "senior":
      return { next: info("elder"), need: "500 trees and sustained contribution", progress: null };
    case "elder":
      return null;
  }
}

export interface LeaderRow {
  wallet: string;
  /** Trees planted and documented (tree-mode captures in accepted packages). */
  trees: number;
  sessions: number;
  /** Batches verified: sessions this wallet signed off as lead for someone else. */
  verified: number;
}

export interface CommunityFile {
  schema: typeof COMMUNITY_SCHEMA;
  /** The month the leaderboard covers, "YYYY-MM" (UTC). */
  month: string;
  generated: string;
  leaderboard: LeaderRow[];
}

const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const count = (v: unknown): v is number => typeof v === "number" && Number.isInteger(v) && v >= 0;

export function parseCommunity(json: unknown): CommunityFile {
  const f = json as Partial<CommunityFile> | null;
  if (f?.schema !== COMMUNITY_SCHEMA) throw new Error(`community file schema must be ${COMMUNITY_SCHEMA}`);
  if (typeof f.month !== "string" || !/^\d{4}-\d{2}$/.test(f.month)) throw new Error("community file month must be YYYY-MM");
  if (typeof f.generated !== "string" || !Number.isFinite(Date.parse(f.generated))) throw new Error("community file has no generated date");
  if (!Array.isArray(f.leaderboard)) throw new Error("leaderboard must be a list");
  const seen = new Set<string>();
  const leaderboard = f.leaderboard.map((raw, i) => {
    const r = raw as Partial<LeaderRow>;
    if (typeof r.wallet !== "string" || !WALLET.test(r.wallet)) throw new Error(`leaderboard[${i}].wallet is not a wallet address`);
    if (seen.has(r.wallet)) throw new Error(`leaderboard names ${r.wallet} twice`);
    seen.add(r.wallet);
    if (!count(r.trees) || !count(r.sessions) || !count(r.verified)) throw new Error(`leaderboard[${i}] counts must be whole numbers`);
    return { wallet: r.wallet, trees: r.trees, sessions: r.sessions, verified: r.verified };
  });
  return { schema: COMMUNITY_SCHEMA, month: f.month, generated: f.generated, leaderboard };
}

/**
 * The month's leaderboard from accepted packages. The caller has already run
 * verifyPackage on each (chain, photos, signatures); this applies the event
 * rule and counts. A package belongs to the month its session was sealed in.
 */
export async function tally(packages: CapturePackage[], file: EventsFile, month: string, hash: Hasher): Promise<LeaderRow[]> {
  const rows = new Map<string, LeaderRow>();
  const row = (wallet: string) => {
    let r = rows.get(wallet);
    if (!r) rows.set(wallet, (r = { wallet, trees: 0, sessions: 0, verified: 0 }));
    return r;
  };
  for (const pkg of packages) {
    if (!pkg.seal || !pkg.signature || pkg.seal.closedAt.slice(0, 7) !== month) continue;
    if ((await authorize(file, pkg, hash)).length) continue;
    // A test event (the beta's online one) plants nothing: it never reaches the leaderboard.
    if (file.events.find((e) => e.id === pkg.header.event?.id)?.test) continue;
    const planter = row(pkg.signature.wallet);
    planter.sessions += 1;
    if (pkg.header.mode === "tree") planter.trees += pkg.entries.length;
    if (pkg.lead && pkg.lead.wallet !== pkg.signature.wallet) row(pkg.lead.wallet).verified += 1;
  }
  return [...rows.values()].sort((a, b) => b.trees - a.trees || b.verified - a.verified || (a.wallet < b.wallet ? -1 : 1));
}
