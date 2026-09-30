/**
 * Planting events and who may plant at them (proof-of-planting/events/v1).
 *
 * Planting is not always open. A session counts only when it was recorded at a
 * published event, inside its dates, by a wallet that event allows:
 *
 *   requires "lead"    anyone may record at the event, and a lead named by the
 *                      event signs each package off on site (capture.ts,
 *                      leadMessage). This is how members who are not Senior
 *                      yet earn field contribution.
 *   requires "senior"  a planting task: only Senior and Elder members
 *                      (whitepaper 9.1, 12.1) may record it, and no lead is
 *                      needed.
 *
 * The file is published by the site (sapling.network/events.json) and is
 * public: anyone can see which wallets could plant at which event. The field
 * app reads it to offer the right events; the desk reads it to decide whether
 * a package counts. The app's check is a convenience — the desk's is the rule.
 *
 * ONE SOURCE OF TRUTH
 * -------------------
 * Copied byte for byte into the field app (sapling-field/src/core/), like
 * capture.ts; test/capture.test.ts fails if the copies differ.
 */
import type { CapturePackage } from "./capture.ts";

export const EVENTS_SCHEMA = "proof-of-planting/events/v1" as const;

export interface PlantingEvent {
  /** Short and permanent, e.g. "EVT-2026-11-CATALCA". It is hashed into every session recorded at the event. */
  id: string;
  name: string;
  species: string;
  mode: "tree" | "plot";
  /** Sessions may be opened from `opens` until `closes` (ISO 8601, UTC). */
  opens: string;
  closes: string;
  /** The planting site as a circle. Sessions carry it as their site area. */
  area?: { lat: number; lon: number; radiusM: number };
  expected?: number;
  requires: "lead" | "senior";
  /** Wallets that may sign sessions off at this event. */
  leads: string[];
}

export interface EventsFile {
  schema: typeof EVENTS_SCHEMA;
  /** Wallets holding the elected ranks. Seed, Sprout and Gardener need no list: they follow from trees. */
  roles: { senior: string[]; elder: string[] };
  events: PlantingEvent[];
}

const WALLET = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/;
const ID = /^[A-Z0-9][A-Z0-9-]{2,39}$/;

function wallets(v: unknown, what: string): string[] {
  if (!Array.isArray(v)) throw new Error(`${what} must be a list of wallets`);
  for (const w of v) if (typeof w !== "string" || !WALLET.test(w)) throw new Error(`${what}: ${JSON.stringify(w)} is not a wallet address`);
  if (new Set(v).size !== v.length) throw new Error(`${what} names a wallet twice`);
  return v as string[];
}

/** Reads the published file strictly: a malformed file is an error, never an empty list of events. */
export function parseEvents(json: unknown): EventsFile {
  const f = json as Partial<EventsFile> | null;
  if (f?.schema !== EVENTS_SCHEMA) throw new Error(`events file schema must be ${EVENTS_SCHEMA}`);
  const roles = { senior: wallets(f.roles?.senior, "roles.senior"), elder: wallets(f.roles?.elder, "roles.elder") };
  if (!Array.isArray(f.events)) throw new Error("events must be a list");
  const seen = new Set<string>();
  const events = f.events.map((raw, i) => {
    const e = raw as Partial<PlantingEvent>;
    const at = `events[${i}]`;
    if (typeof e.id !== "string" || !ID.test(e.id)) throw new Error(`${at}.id must be capitals, digits and dashes`);
    if (seen.has(e.id)) throw new Error(`${at}.id ${e.id} is used twice`);
    seen.add(e.id);
    for (const k of ["name", "species"] as const)
      if (typeof e[k] !== "string" || !e[k]!.trim() || e[k]!.length > 80) throw new Error(`${at}.${k} must be a short text`);
    if (e.mode !== "tree" && e.mode !== "plot") throw new Error(`${at}.mode must be tree or plot`);
    if (e.requires !== "lead" && e.requires !== "senior") throw new Error(`${at}.requires must be lead or senior`);
    const opens = Date.parse(String(e.opens)), closes = Date.parse(String(e.closes));
    if (!Number.isFinite(opens) || !Number.isFinite(closes)) throw new Error(`${at}: opens and closes must be dates`);
    if (closes <= opens) throw new Error(`${at}: closes must be after opens`);
    if (e.area !== undefined) {
      const a = e.area;
      if (!(Math.abs(a?.lat) <= 90 && Math.abs(a?.lon) <= 180 && a?.radiusM > 0 && a.radiusM <= 50_000))
        throw new Error(`${at}.area must be a latitude, a longitude and a radius in metres`);
    }
    if (e.expected !== undefined && !(Number.isInteger(e.expected) && e.expected > 0)) throw new Error(`${at}.expected must be a whole number above zero`);
    const leads = wallets(e.leads, `${at}.leads`);
    if (e.requires === "lead" && !leads.length) throw new Error(`${at}: an event that requires a lead must name at least one`);
    return { id: e.id, name: e.name!.trim(), species: e.species!.trim(), mode: e.mode, opens: e.opens!, closes: e.closes!, ...(e.area ? { area: e.area } : {}), ...(e.expected ? { expected: e.expected } : {}), requires: e.requires, leads } as PlantingEvent;
  });
  return { schema: EVENTS_SCHEMA, roles, events };
}

export type EventState = "upcoming" | "open" | "closed";

export function eventState(e: PlantingEvent, now: number): EventState {
  return now < Date.parse(e.opens) ? "upcoming" : now > Date.parse(e.closes) ? "closed" : "open";
}

export function isElected(file: EventsFile, wallet: string): boolean {
  return file.roles.senior.includes(wallet) || file.roles.elder.includes(wallet);
}

export function isLead(e: PlantingEvent, wallet: string): boolean {
  return e.leads.includes(wallet);
}

/** May this wallet open a session at this event now? `null` when it may; otherwise why not. */
export function whyNotJoin(file: EventsFile, e: PlantingEvent, wallet: string | null, now: number): string | null {
  const state = eventState(e, now);
  if (state === "upcoming") return "This event has not opened yet.";
  if (state === "closed") return "This event has closed.";
  if (!wallet) return "Connect your wallet: an event session is tied to the wallet that records it.";
  if (e.requires === "senior" && !isElected(file, wallet)) return "This is a planting task for Senior and Elder members.";
  return null;
}

/**
 * The desk's rule: does this package count as a planting at a published event?
 * Returns the problems; none means it does. Run after verifyPackage, which
 * checks the chain and both signatures themselves.
 */
export function authorize(file: EventsFile, pkg: CapturePackage): string[] {
  const problems: string[] = [];
  const h = pkg.header;
  if (!h.event) return ["the session names no event: planting is recorded at a published event"];
  const e = file.events.find((x) => x.id === h.event!.id);
  if (!e) return [`event ${h.event.id} is not in the published events file`];

  const opened = Date.parse(h.createdAt);
  if (!(opened >= Date.parse(e.opens) && opened <= Date.parse(e.closes))) problems.push(`session opened ${h.createdAt}, outside the event (${e.opens} to ${e.closes})`);
  if (h.mode !== e.mode) problems.push(`session mode is ${h.mode}, the event's is ${e.mode}`);
  if (e.area && JSON.stringify(h.siteArea) !== JSON.stringify(e.area)) problems.push("the session's site area is not the event's");

  const capturer = pkg.signature?.wallet;
  if (!capturer) problems.push("the package is not signed by the capturer");
  if (e.requires === "senior") {
    if (capturer && !isElected(file, capturer)) problems.push(`${capturer} is not a Senior or Elder member, and this task requires one`);
  } else {
    if (!pkg.lead) problems.push("no lead sign-off, and this event requires one");
    else if (!isLead(e, pkg.lead.wallet)) problems.push(`${pkg.lead.wallet} signed the package off but is not a lead of ${e.id}`);
  }
  return problems;
}
