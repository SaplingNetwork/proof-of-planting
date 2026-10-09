/**
 * The closed beta's count: who earned which task, and how much SAPN.
 *
 * The rules are the published terms (sapling.network/beta/): nine tasks worth
 * 1,500 SAPN, a bonus pool of 12,500 for problems found, nothing for anyone
 * removed under the rules, and — for someone who left — every task done
 * before leaving except the 14 days.
 *
 * Two kinds of evidence, never mixed:
 *
 *   chain   buy, refund, event — read from devnet by scripts/beta-tally.ts.
 *           A hand-written tick cannot add these: a typo in the testers file
 *           must not become a payment.
 *   team    intro, practice, survey, review — ticked in the testers file by
 *           the team, the only way to know them. `wallet` and `stay` are
 *           also worked out (a wallet that paid or signed has connected; the
 *           14 days from the join date) and may be ticked by hand when the
 *           Play console says otherwise.
 *
 * The app shows each tester the same list from their phone
 * (sapling-field/src/beta/tasks.ts); this count is the one that pays.
 * Pure: no network, no files.
 */

export const BETA_SCHEMA = "sapling/beta-testers/v1" as const;

export const TASK_SAPN = {
  stay: 400,
  intro: 100,
  wallet: 100,
  buy: 150,
  refund: 150,
  practice: 100,
  event: 200,
  survey: 150,
  review: 150,
} as const;
export type TaskId = keyof typeof TASK_SAPN;
export const TASK_IDS = Object.keys(TASK_SAPN) as TaskId[];

/** Tasks the team may tick by hand. The others come only from the chain. */
export const MANUAL: readonly TaskId[] = ["stay", "intro", "wallet", "practice", "survey", "review"];

export const BONUS_SAPN = { minor: 250, significant: 1000, security: 2500 } as const;
export type BonusLevel = keyof typeof BONUS_SAPN;
export const BONUS_POOL = 12_500;
export const STAY_DAYS = 14;
/** Real trees planted in the name of each tester who completes the 14 days (decided 4 Oct 2026). Not SAPN, not cash. */
export const TREES_FOR_STAY = 5;

export interface Bonus {
  level: BonusLevel;
  /** When the report was made (YYYY-MM-DD): the pool is spent in this order. */
  date: string;
  /** What was found, or a link to the #beta message. */
  note: string;
}

export interface Tester {
  /** How the team knows them (Discord name). Not published. */
  handle: string;
  /** Discord user id, when they joined through /apply: the desk gives the Beta Tester role to it. */
  discord?: string;
  wallet: string;
  /** The day they joined the test track (YYYY-MM-DD). */
  joined: string;
  /** The day they left, if they did. */
  left?: string | null;
  /** Ticked by the team. Only tasks in MANUAL are accepted. */
  done?: TaskId[];
  bonus?: Bonus[];
  /** Removed under the rules (scripts, several accounts…): the reason. Earns nothing. */
  out?: string | null;
  /** The identity check at Didit (scripts/kyc.ts). The chain's attestation is what counts; this is the desk's working note. */
  idCheck?: IdCheck;
}

export interface IdCheck {
  /** Didit session, while it exists at Didit. Removed once the session is deleted there. */
  session?: string;
  /** One-way, salted fingerprint of the identity document (src/didit.ts): one person, one wallet. */
  fingerprint?: string;
  /** One-way, salted fingerprint of name and date of birth (src/didit.ts): the same person on another document. */
  person?: string;
  result?: "work" | "work+holding" | "none";
  /** The day it was decided (YYYY-MM-DD). */
  decided?: string;
  /** Whether the session, with the document and selfie, has been deleted at Didit. */
  deleted?: boolean;
}

export interface BetaFile {
  schema: typeof BETA_SCHEMA;
  /** The beta's first and last day (YYYY-MM-DD, UTC). Chain tasks count inside these days. */
  starts: string;
  ends: string;
  /** The test planting events whose lead-signed sessions count for the event task. */
  events: string[];
  testers: Tester[];
  /** Applications the team turned down, so they are not shown again: by Discord user id (Discord's /apply)
   *  or by wallet (the web form, sapling.network/apply, which has no Discord account behind it). */
  declined?: { discord?: string; wallet?: string; at: string; reason?: string }[];
}

const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const DISCORD_ID = /^\d{15,21}$/;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const DAY_S = 86_400;

/** Start of a UTC day, in seconds. */
export function dayStart(d: string): number {
  if (!DATE.test(d) || Number.isNaN(Date.parse(`${d}T00:00:00Z`))) throw new Error(`not a date: ${JSON.stringify(d)}`);
  return Date.parse(`${d}T00:00:00Z`) / 1000;
}

/** Reads the testers file strictly: a malformed file is an error, never a shorter list. */
export function parseBetaFile(json: unknown): BetaFile {
  const f = json as Partial<BetaFile> | null;
  if (f?.schema !== BETA_SCHEMA) throw new Error(`testers file schema must be ${BETA_SCHEMA}`);
  if (dayStart(f.starts!) > dayStart(f.ends!)) throw new Error("the beta ends before it starts");
  if (!Array.isArray(f.events) || f.events.some((e) => typeof e !== "string")) throw new Error("events must be a list of event ids");
  if (!Array.isArray(f.testers)) throw new Error("testers must be a list");
  const wallets = new Set<string>();
  const handles = new Set<string>();
  const discords = new Set<string>();
  f.testers.forEach((t, i) => {
    const at = `testers[${i}]`;
    if (typeof t?.handle !== "string" || !t.handle.trim()) throw new Error(`${at}.handle is missing`);
    if (typeof t.wallet !== "string" || !WALLET.test(t.wallet)) throw new Error(`${at}.wallet is not a wallet address`);
    if (wallets.has(t.wallet)) throw new Error(`${at}: wallet ${t.wallet} is listed twice — one person, one wallet`);
    if (handles.has(t.handle)) throw new Error(`${at}: ${t.handle} is listed twice`);
    wallets.add(t.wallet);
    handles.add(t.handle);
    if (t.discord != null) {
      if (!DISCORD_ID.test(t.discord)) throw new Error(`${at}.discord is not a Discord user id`);
      if (discords.has(t.discord)) throw new Error(`${at}: Discord user ${t.discord} is listed twice`);
      discords.add(t.discord);
    }
    dayStart(t.joined);
    if (t.left != null) {
      if (dayStart(t.left) < dayStart(t.joined)) throw new Error(`${at}: left before joining`);
    }
    for (const id of t.done ?? []) {
      if (!(id in TASK_SAPN)) throw new Error(`${at}.done: unknown task ${JSON.stringify(id)}`);
      if (!MANUAL.includes(id)) throw new Error(`${at}.done: ${id} is read from the chain, it cannot be ticked by hand`);
    }
    const id = t.idCheck;
    if (id != null) {
      if (typeof id !== "object") throw new Error(`${at}.idCheck must be an object`);
      if (id.session != null && !/^[0-9a-f-]{36}$/i.test(id.session)) throw new Error(`${at}.idCheck.session is not a session id`);
      if (id.fingerprint != null && !/^[0-9a-f]{64}$/.test(id.fingerprint)) throw new Error(`${at}.idCheck.fingerprint is not a fingerprint`);
      if (id.person != null && !/^[0-9a-f]{64}$/.test(id.person)) throw new Error(`${at}.idCheck.person is not a fingerprint`);
      if (id.result != null && !["work", "work+holding", "none"].includes(id.result)) throw new Error(`${at}.idCheck.result is unknown`);
      if (id.decided != null) dayStart(id.decided);
      if (id.deleted != null && typeof id.deleted !== "boolean") throw new Error(`${at}.idCheck.deleted must be true or false`);
    }
    for (const b of t.bonus ?? []) {
      if (!(b?.level in BONUS_SAPN)) throw new Error(`${at}.bonus: level must be minor, significant or security`);
      dayStart(b.date);
      if (typeof b.note !== "string" || !b.note.trim()) throw new Error(`${at}.bonus: every bonus needs a note`);
    }
  });
  if (f.declined != null) {
    if (!Array.isArray(f.declined)) throw new Error("declined must be a list");
    f.declined.forEach((d, i) => {
      if (d?.discord != null ? !DISCORD_ID.test(String(d.discord)) : !WALLET.test(String(d?.wallet)))
        throw new Error(`declined[${i}] needs a Discord user id or, for a web application, a wallet`);
      dayStart(d.at);
      if (d.reason != null && (typeof d.reason !== "string" || d.reason.length > 200)) throw new Error(`declined[${i}].reason must be a short text`);
    });
  }
  return f as BetaFile;
}

/** What the chain says, gathered by the script. */
export interface ChainFacts {
  /** Order payments into the devnet treasury, with whether each was refunded. */
  orders: readonly { signature: string; payer: string; paidAt: number; refunded: boolean }[];
  /** Verified event sessions (lead-signed, or with the online event's code): who captured them, at which event, when sealed (seconds); lead is "" where none signed. */
  sessions: readonly { capturer: string; lead: string; event: string; sealedAt: number }[];
}

export type Mark = "chain" | "team" | "worked out" | "";

export interface Row {
  handle: string;
  wallet: string;
  /** How each task was earned; "" for not earned. */
  tasks: Record<TaskId, Mark>;
  tasksSapn: number;
  bonusSapn: number;
  total: number;
  /** Trees to plant in this tester's name. */
  trees: number;
  notes: string[];
}

export interface Tally {
  rows: Row[];
  pool: { asked: number; paid: number; left: number };
  total: number;
  trees: number;
}

export function tally(file: BetaFile, chain: ChainFacts, now: number): Tally {
  const begins = dayStart(file.starts);
  const closes = dayStart(file.ends) + DAY_S; // the last day counts in full

  // The pool is spent in report order; a bonus that no longer fits is not paid.
  const bonuses = file.testers
    .flatMap((t) => (t.out ? [] : (t.bonus ?? []).map((b, i) => ({ wallet: t.wallet, i, b }))))
    .sort((a, b) => dayStart(a.b.date) - dayStart(b.b.date));
  let poolLeft = BONUS_POOL;
  let asked = 0;
  const paidBonus = new Map<string, number>();
  const unpaid = new Map<string, number>();
  for (const { wallet, b } of bonuses) {
    const amount = BONUS_SAPN[b.level];
    asked += amount;
    if (amount <= poolLeft) {
      poolLeft -= amount;
      paidBonus.set(wallet, (paidBonus.get(wallet) ?? 0) + amount);
    } else unpaid.set(wallet, (unpaid.get(wallet) ?? 0) + 1);
  }

  const rows = file.testers.map((t): Row => {
    const tasks = Object.fromEntries(TASK_IDS.map((id) => [id, ""])) as Record<TaskId, Mark>;
    const notes: string[] = [];
    const joined = dayStart(t.joined);
    const leftAt = t.left ? dayStart(t.left) + DAY_S : null;
    // Chain tasks count inside the beta, and not after the tester left.
    const until = Math.min(closes, leftAt ?? Infinity);
    const inside = (s: number) => s >= begins && s < until;

    if (t.out) {
      notes.push(`removed: ${t.out}`);
      return { handle: t.handle, wallet: t.wallet, tasks, tasksSapn: 0, bonusSapn: 0, total: 0, trees: 0, notes };
    }

    const orders = chain.orders.filter((o) => o.payer === t.wallet && inside(o.paidAt));
    if (orders.length) tasks.buy = "chain";
    if (orders.some((o) => o.refunded)) tasks.refund = "chain";
    const event = chain.sessions.find((s) => s.capturer === t.wallet && s.lead !== t.wallet && file.events.includes(s.event) && inside(s.sealedAt));
    if (event) tasks.event = "chain";

    // A wallet that paid or signed a session has been connected.
    if (orders.length || chain.sessions.some((s) => s.capturer === t.wallet)) tasks.wallet = "worked out";

    const stayUntil = Math.min(now, leftAt ?? Infinity);
    if (stayUntil - joined >= STAY_DAYS * DAY_S) tasks.stay = "worked out";
    else if (leftAt) notes.push("left before 14 days: the stay task is not paid");

    for (const id of t.done ?? []) if (!tasks[id]) tasks[id] = "team";

    const tasksSapn = TASK_IDS.reduce((n, id) => n + (tasks[id] ? TASK_SAPN[id] : 0), 0);
    const bonusSapn = paidBonus.get(t.wallet) ?? 0;
    const cut = unpaid.get(t.wallet);
    if (cut) notes.push(`${cut} bonus${cut === 1 ? "" : "es"} not paid: the pool had run out`);
    return { handle: t.handle, wallet: t.wallet, tasks, tasksSapn, bonusSapn, total: tasksSapn + bonusSapn, trees: tasks.stay ? TREES_FOR_STAY : 0, notes };
  });

  return { rows, pool: { asked, paid: BONUS_POOL - poolLeft, left: poolLeft }, total: rows.reduce((n, r) => n + r.total, 0), trees: rows.reduce((n, r) => n + r.trees, 0) };
}
