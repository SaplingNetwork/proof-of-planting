/**
 * Which orders a planting closes.
 *
 * A batch rarely matches the queue. Six people order 150 trees between them
 * and we plant 100 on the day the partner has capacity — so 100 of those
 * trees become certificates and 50 stay owed. The question this module
 * answers is *whose* 100.
 *
 * It has to be answered by a rule rather than by whoever is running the
 * script, because the alternative is a person deciding which customers get
 * served first. Oldest order first is the only division that is both
 * defensible and checkable: the person who paid in March is owed their trees
 * before the person who paid in June, and anyone reading the chain can
 * recompute the same answer. No discretion, nothing to explain away.
 *
 * PARTIAL FILLS ARE NORMAL, NOT AN ERROR
 * --------------------------------------
 * fulfill-orders used to stop outright when more was owed than a batch
 * covered, which made the ordinary case — a queue longer than one day's
 * planting — unrunnable. An order of 75 can take 40 trees from this batch
 * and 35 from the next; the buyer receives 40 certificates now and 35 later,
 * each one still tied to the batch that actually produced it.
 *
 * WHAT ALREADY EXISTS IS SUBTRACTED FIRST
 * ---------------------------------------
 * Certificates already held are applied against a buyer's own orders oldest
 * first, so a returning buyer's earlier order is closed before their later
 * one. Same rule at both levels, and the same rule the /plant page uses when
 * it tells someone which of their orders has been fulfilled.
 */

export interface Order {
  /** Wallet that paid. */
  buyer: string;
  /** Trees this order paid for. */
  trees: number;
  /** Block time, seconds. Ties break on signature so the result is stable. */
  at: number;
  signature: string;
}

/** Certificates a wallet holds now — read from the chain, never remembered. */
export interface Held {
  buyer: string;
  certificates: number;
}

export interface Line {
  order: Order;
  /** Still owed on this order before this batch. */
  outstanding: number;
  /** Trees this batch gives it. May be 0, may be less than outstanding. */
  fromBatch: number;
}

export interface Plan {
  /** Every outstanding order, oldest first, whether or not it is filled. */
  lines: Line[];
  /** Trees the batch actually places. */
  used: number;
  /** Trees planted but not owed to anyone — over-planting, not an error. */
  spare: number;
  /** Trees still owed after this batch. */
  stillOwed: number;
}

function chronological(a: Order, b: Order): number {
  return a.at - b.at || a.signature.localeCompare(b.signature);
}

/**
 * Outstanding trees per order, after subtracting what each buyer already
 * holds. Orders come back oldest first.
 */
export function outstandingByOrder(orders: readonly Order[], held: readonly Held[]): Line[] {
  const credit = new Map<string, number>();
  for (const h of held) {
    credit.set(h.buyer, Math.max(0, Math.floor(h.certificates)) + (credit.get(h.buyer) ?? 0));
  }

  return [...orders].sort(chronological).map((order) => {
    const trees = Math.max(0, Math.floor(order.trees));
    const have = credit.get(order.buyer) ?? 0;
    /* A buyer's certificates close their own earliest orders first, so the
       credit is spent as we walk forward through their history. */
    const applied = Math.min(have, trees);
    credit.set(order.buyer, have - applied);
    return { order, outstanding: trees - applied, fromBatch: 0 };
  });
}

/**
 * Hand out a batch's trees against the queue.
 *
 * `capacity` is what was actually planted and evidenced — never what we hoped
 * to plant. Everything downstream mints against this, so a number that is not
 * backed by evidence would create certificates for trees that do not exist.
 */
export function allocate(
  orders: readonly Order[],
  held: readonly Held[],
  capacity: number,
): Plan {
  const lines = outstandingByOrder(orders, held);
  let left = Number.isFinite(capacity) ? Math.max(0, Math.floor(capacity)) : 0;

  for (const line of lines) {
    if (left === 0) break;
    const take = Math.min(left, line.outstanding);
    line.fromBatch = take;
    left -= take;
  }

  const used = lines.reduce((a, l) => a + l.fromBatch, 0);
  const stillOwed = lines.reduce((a, l) => a + (l.outstanding - l.fromBatch), 0);
  return { lines, used, spare: left, stillOwed };
}

/** Per-buyer totals for a plan — what the minting step actually needs. */
export function perBuyer(plan: Plan): { buyer: string; trees: number }[] {
  const sum = new Map<string, number>();
  for (const l of plan.lines) {
    if (l.fromBatch > 0) sum.set(l.order.buyer, (sum.get(l.order.buyer) ?? 0) + l.fromBatch);
  }
  return [...sum].map(([buyer, trees]) => ({ buyer, trees }));
}
