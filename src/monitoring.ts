/**
 * Monitoring: how planted batches are doing (proof-of-planting/monitoring/v1).
 *
 * WHY A SEPARATE FILE
 * -------------------
 * A batch record is anchored on-chain, so it cannot change; survival does,
 * every season. Checks are therefore published beside the records, in
 * sapling.network/monitoring.json, each naming the batch it looked at. The
 * whitepaper (9.5) commits to three years of checks per batch and to
 * publishing the survival rate, losses included, not only the planting count.
 *
 * WHO MAY RECORD AND WHO SIGNS OFF
 * --------------------------------
 * Anyone at the site may record a check. It counts once a lead, Senior or
 * Elder signs it off who is not the one who recorded it — and, checked at the
 * desk against the capture packages, did not plant the batch: a planter
 * vouching for their own trees' survival is the overstatement this exists to
 * prevent. A batch planted by a partner organisation is reported by the
 * partner (source "partner"); a community check of it is a spot check.
 *
 * WHAT IS NEVER PUBLIC
 * --------------------
 * Tree positions. A site is shown at about a kilometre (two decimals of a
 * degree), enough to say where the trees are and too coarse to walk to one.
 * The parser rejects any coordinate in a check and any site point finer than
 * that, so the rule holds by construction rather than by care.
 *
 * ONE SOURCE OF TRUTH
 * -------------------
 * Copied byte for byte into the field app (sapling-field/src/core/), like
 * capture.ts and events.ts; test/capture.test.ts fails if the copies differ.
 */

export const MONITORING_SCHEMA = "proof-of-planting/monitoring/v1" as const;

/** Whitepaper 9.5: active monitoring runs through the third growing season. */
export const MONITORING_MONTHS = 36;

export interface Site {
  id: string;
  name: string;
  /** Province or district, in words. */
  region: string;
  /** About a kilometre: at most two decimals of a degree. */
  area: { lat: number; lon: number };
  species: string[];
  batches: string[];
}

export interface Check {
  id: string;
  batchId: string;
  /** YYYY-MM-DD */
  checkedAt: string;
  /** Months after planting this check belongs to, e.g. 6, 12, 24, 36. */
  months: number;
  alive: number;
  damaged: number;
  dead: number;
  notFound: number;
  /** Trees planted again in place of losses, recorded with this check. */
  replanted?: number;
  source: "community" | "partner";
  /** Community: the recording wallet. Partner: the partner's name. */
  recordedBy: string;
  /** Community: the wallet that signed it off. Partner reports have none. */
  signedOffBy?: string;
  signedOffRole?: "lead" | "senior" | "elder";
  note?: string;
}

export interface MonitoringFile {
  schema: typeof MONITORING_SCHEMA;
  updatedAt: string;
  sites: Site[];
  checks: Check[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const COORD_KEYS = /^(lat|lon|lng|latitude|longitude|position|positions|coords?|coordinates|gps|track|location)$/i;
const isCount = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0;
const decimals = (n: number) => (String(n).split(".")[1] ?? "").length;

/** Throws with every problem listed; returns the file typed when it is sound. */
export function parseMonitoring(raw: unknown, knownBatches?: Iterable<string>): MonitoringFile {
  const p: string[] = [];
  const f = raw as MonitoringFile;
  if (typeof f !== "object" || f === null) throw new Error("monitoring file must be an object");
  if (f.schema !== MONITORING_SCHEMA) p.push(`schema must be ${MONITORING_SCHEMA}`);
  if (typeof f.updatedAt !== "string" || !DATE.test(f.updatedAt)) p.push("updatedAt must be YYYY-MM-DD");
  if (!Array.isArray(f.sites)) p.push("sites must be an array");
  if (!Array.isArray(f.checks)) p.push("checks must be an array");
  if (p.length) throw new Error(p.join("; "));

  const known = knownBatches ? new Set(knownBatches) : null;
  const siteIds = new Set<string>();
  const siteOfBatch = new Map<string, string>();
  for (const [i, s] of f.sites.entries()) {
    const at = `sites[${i}]`;
    if (typeof s.id !== "string" || !s.id) p.push(`${at}.id is required`);
    else if (siteIds.has(s.id)) p.push(`${at}.id ${s.id} is used twice`);
    else siteIds.add(s.id);
    if (typeof s.name !== "string" || !s.name) p.push(`${at}.name is required`);
    if (typeof s.region !== "string" || !s.region) p.push(`${at}.region is required`);
    const a = s.area;
    if (typeof a !== "object" || a === null || typeof a.lat !== "number" || typeof a.lon !== "number" || Math.abs(a.lat) > 90 || Math.abs(a.lon) > 180) {
      p.push(`${at}.area must be { lat, lon }`);
    } else if (decimals(a.lat) > 2 || decimals(a.lon) > 2) {
      p.push(`${at}.area is finer than about a kilometre: use at most two decimals`);
    }
    for (const k of Object.keys(s)) if (k !== "area" && COORD_KEYS.test(k)) p.push(`${at}.${k}: a site is located only by its area`);
    if (!Array.isArray(s.species) || !s.species.every((x) => typeof x === "string")) p.push(`${at}.species must be a list of names`);
    if (!Array.isArray(s.batches) || !s.batches.every((x) => typeof x === "string")) p.push(`${at}.batches must be a list of batch ids`);
    else
      for (const b of s.batches) {
        if (siteOfBatch.has(b)) p.push(`batch ${b} is listed under two sites`);
        siteOfBatch.set(b, s.id);
        if (known && !known.has(b)) p.push(`${at}: batch ${b} is not a published record`);
      }
  }

  const checkIds = new Set<string>();
  for (const [i, c] of f.checks.entries()) {
    const at = `checks[${i}]`;
    if (typeof c.id !== "string" || !c.id) p.push(`${at}.id is required`);
    else if (checkIds.has(c.id)) p.push(`${at}.id ${c.id} is used twice`);
    else checkIds.add(c.id);
    if (typeof c.batchId !== "string" || !siteOfBatch.has(c.batchId)) p.push(`${at}: batch ${c.batchId} is not under any site`);
    if (typeof c.checkedAt !== "string" || !DATE.test(c.checkedAt)) p.push(`${at}.checkedAt must be YYYY-MM-DD`);
    if (!Number.isInteger(c.months) || c.months < 1 || c.months > MONITORING_MONTHS) p.push(`${at}.months must be 1 to ${MONITORING_MONTHS}`);
    for (const k of ["alive", "damaged", "dead", "notFound"] as const) if (!isCount(c[k])) p.push(`${at}.${k} must be a whole number`);
    if (c.replanted !== undefined && !isCount(c.replanted)) p.push(`${at}.replanted must be a whole number`);
    if (isCount(c.alive) && isCount(c.damaged) && isCount(c.dead) && isCount(c.notFound) && checked(c) === 0) p.push(`${at} counts no trees`);
    for (const k of Object.keys(c)) if (COORD_KEYS.test(k)) p.push(`${at}.${k}: tree positions are never published`);
    if (c.source === "community") {
      if (typeof c.recordedBy !== "string" || !c.recordedBy) p.push(`${at}.recordedBy is required`);
      if (typeof c.signedOffBy !== "string" || !c.signedOffBy) p.push(`${at}: a community check counts only once it is signed off`);
      else if (c.signedOffBy === c.recordedBy) p.push(`${at}: signed off by the wallet that recorded it`);
      if (!["lead", "senior", "elder"].includes(c.signedOffRole as string)) p.push(`${at}.signedOffRole must be lead, senior or elder`);
    } else if (c.source === "partner") {
      if (typeof c.recordedBy !== "string" || !c.recordedBy) p.push(`${at}.recordedBy must name the partner`);
    } else p.push(`${at}.source must be community or partner`);
  }
  if (p.length) throw new Error(p.join("; "));
  return f;
}

/** Trees the check looked for. */
export function checked(c: Check): number {
  return c.alive + c.damaged + c.dead + c.notFound;
}

/**
 * Share of the checked trees still standing. Damaged trees are alive; a tree
 * not found counts as lost — the rate would otherwise rise whenever a visitor
 * gave up looking.
 */
export function survival(c: Check): number {
  return (c.alive + c.damaged) / checked(c);
}

/** Every batch's checks, oldest first. */
export function timelines(f: MonitoringFile): Map<string, Check[]> {
  const out = new Map<string, Check[]>();
  for (const c of f.checks) out.set(c.batchId, [...(out.get(c.batchId) ?? []), c]);
  for (const list of out.values()) list.sort((a, b) => a.months - b.months || a.checkedAt.localeCompare(b.checkedAt));
  return out;
}

/** The latest check of a batch, or null when it has not been checked yet. */
export function latestCheck(f: MonitoringFile, batchId: string): Check | null {
  const list = timelines(f).get(batchId);
  return list ? list[list.length - 1] : null;
}

/**
 * A site's standing trees over the trees checked, from each batch's latest
 * check. Null until one of its batches has been checked.
 */
export function siteSurvival(f: MonitoringFile, site: Site): { checked: number; standing: number; rate: number } | null {
  let total = 0;
  let standing = 0;
  for (const b of site.batches) {
    const c = latestCheck(f, b);
    if (!c) continue;
    total += checked(c);
    standing += c.alive + c.damaged;
  }
  return total ? { checked: total, standing, rate: standing / total } : null;
}

export function siteOf(f: MonitoringFile, batchId: string): Site | null {
  return f.sites.find((s) => s.batches.includes(batchId)) ?? null;
}
