/**
 * Adds the closed beta's online planting event to the site's events file.
 *
 *   node --experimental-strip-types scripts/online-event.ts --opens=2026-10-24T17:00:00Z --hours=3
 *       [--id=EVT-2026-10-BETA] [--events=<site events.json>]
 *
 * A random code is made here. Only its hash goes into events.json, which is
 * public; the code itself is written to records/beta/event-code.txt (not in
 * git) and printed, to be announced on Discord when the event opens. Testers
 * type it in the app when they open the session. The event is a test event:
 * it plants nothing and never reaches the leaderboard (src/events.ts).
 *
 * Running it again for the same id replaces that event with a new code.
 * Afterwards: build and deploy the site, and put the id in the Masa's
 * "Test event ids".
 */
import { createHash, randomInt } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

import type { Hasher } from "../src/capture.ts";
import { eventCodeHash, parseEvents, type PlantingEvent } from "../src/events.ts";

const flag = (k: string) => process.argv.find((a) => a.startsWith(`--${k}=`))?.slice(k.length + 3);
const id = flag("id") ?? "EVT-2026-10-BETA";
const opens = flag("opens");
const hours = Number(flag("hours") ?? "3");
const EVENTS = flag("events") ?? join("..", "Sapling Network", "sapling-v6", "events.json");

if (!opens || !Number.isFinite(Date.parse(opens))) throw new Error("--opens=<ISO time, UTC> is needed, e.g. --opens=2026-10-24T17:00:00Z");
if (!(hours > 0 && hours <= 48)) throw new Error("--hours must be between 0 and 48");

// No 0/O, 1/I/L: read aloud or copied from a screen, it should not be mistyped.
const ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
/* Twelve characters, not six. The hash is published days before the event
   opens, and a plain sha256 of six characters from 31 (887 million codes) is
   tried in full by one laptop in minutes: the code would be known before it was
   announced (24 Oct 2026 audit). 31^12 is about 8 x 10^17 codes, years for a
   graphics card, for a code that only matters for a few hours. Shown in groups
   of four; normalizeCode drops the dashes, so testers may type it either way. */
const CODE_LENGTH = 12;
const code = Array.from({ length: CODE_LENGTH }, () => ALPHABET[randomInt(ALPHABET.length)]).join("");
const shown = code.match(/.{1,4}/g)!.join("-");
const hash: Hasher = async (b) => createHash("sha256").update(b).digest("hex");

const event: PlantingEvent = {
  id,
  name: "Sapling beta: online planting event",
  species: "Any plant, or the session code card",
  mode: "plot",
  opens: new Date(Date.parse(opens)).toISOString(),
  closes: new Date(Date.parse(opens) + hours * 3_600_000).toISOString(),
  requires: "code",
  leads: [],
  test: true,
  codeHash: await eventCodeHash(id, code, hash),
};

const file = parseEvents(JSON.parse(readFileSync(EVENTS, "utf8")));
const events = [...file.events.filter((e) => e.id !== id), event];
const out = { ...file, events };
parseEvents(out); // what is written must read back
writeFileSync(EVENTS, JSON.stringify(out, null, 2) + "\n");

mkdirSync(join("records", "beta"), { recursive: true });
writeFileSync(join("records", "beta", "event-code.txt"), `${id}\n${shown}\nopens ${event.opens}\ncloses ${event.closes}\n`);

console.log(`✓ ${id} in ${EVENTS}`);
console.log(`  opens  ${event.opens}\n  closes ${event.closes}`);
console.log(`  code   ${shown}   (announce it on Discord when the event opens; kept in records/beta/event-code.txt)`);
console.log("  next: build and deploy the site; add the id to the Masa's Test event ids");
