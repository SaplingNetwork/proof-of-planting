// needs: site
/**
 * /join -- "Join a planting", the first step of the public beta's user journey.
 *
 * The page reads /events.json at run time. Today the file holds no event, so
 * what most visitors see is the empty state; and an unreadable file must not
 * look like an empty one ("could not check" and "nothing there" are different
 * answers). The page's own script is run here against a minimal stand-in DOM,
 * with the published file, with a failed fetch, and with made-up events.
 *
 * It is also a page that must not sell: no price, yield, token sale or reward
 * language, and the brand is always written "Sapling Network".
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const KOK = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "Sapling Network");
const SITE = join(KOK, "sapling-v6");
const ham = readFileSync(join(SITE, "join", "index.html"), "utf8");
/* What a reader can see: the static text, plus every string the scripts can put on the page. */
const duz = (
  ham.replace(/<(script|style)\b[\s\S]*?<\/\1>/g, " ") + " " +
  [...ham.matchAll(/<script>([\s\S]*?)<\/script>/g)].flatMap((m) => m[1].match(/"(?:[^"\\]|\\.)*"/g) ?? []).join(" ")
).replace(/<[^>]+>/g, " ").replace(/&[a-z]+;/g, " ").replace(/\s+/g, " ");
const DISCORD = "https://discord.gg/4weGg4YsAR";

/* ------------------------------------------------ the page's script, run */

interface Node { tag: string; id: string; className: string; href: string; children: Node[]; textContent: string; appendChild(c: Node): Node }

function node(tag: string): Node {
  let own = "";
  const n = {
    tag, id: "", className: "", href: "", target: "", rel: "", children: [] as Node[],
    appendChild(c: Node) { n.children.push(c); return c; },
    get textContent(): string { return own + n.children.map((c) => c.textContent).join(""); },
    set textContent(v: string) { own = String(v); n.children = []; },
  };
  return n as unknown as Node;
}

function find(n: Node, pred: (x: Node) => boolean): Node[] {
  return (pred(n) ? [n] : []).concat(...n.children.map((c) => find(c, pred)));
}

const script = [...ham.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes("/events.json"));

async function render(fetchResult: { ok: boolean; status: number; body?: unknown }) {
  assert.ok(script, "the page has no script that reads /events.json");
  const box = node("div"), err = node("p");
  const document = {
    getElementById: (id: string) => (id === "events" ? box : id === "err" ? err : null),
    createElement: node,
    createTextNode: (t: string) => ({ tag: "#text", children: [], textContent: t }),
  };
  let asked = "";
  const fetch = (url: string) => {
    asked = url;
    return Promise.resolve({ ok: fetchResult.ok, status: fetchResult.status, json: () => Promise.resolve(fetchResult.body) });
  };
  const quiet = { error() {} };
  new Function("document", "fetch", "console", script!)(document, fetch, quiet);
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  return { box, err, asked };
}

const published = JSON.parse(readFileSync(join(SITE, "events.json"), "utf8"));
const day = 86_400_000;
const event = (over: Record<string, unknown>) => ({
  id: "EVT-TEST-1", name: "Example planting", species: "Quercus robur", mode: "tree",
  opens: new Date(Date.now() + 10 * day).toISOString(), closes: new Date(Date.now() + 11 * day).toISOString(),
  requires: "lead", leads: [], ...over,
});
const file = (events: unknown[]) => ({ schema: "proof-of-planting/events/v1", roles: { senior: [], elder: [] }, events });

test("/join reads the published events file", async () => {
  const { asked } = await render({ ok: true, status: 200, body: published });
  assert.equal(asked, "/events.json");
});

test("with the published file as it is today, the page shows the empty state", async () => {
  if (published.events.length) return; // once a planting is published, the next tests cover the list
  const { box, err } = await render({ ok: true, status: 200, body: published });
  const t = box.textContent;
  assert.ok(t.includes("No planting is scheduled yet"), t);
  assert.ok(t.includes("first witnessed planting is being arranged for this planting season"), t);
  assert.ok(t.includes("Telegram opens next"), t);
  assert.deepEqual(find(box, (n) => n.tag === "a" && n.href === DISCORD).length, 1, "no Discord link in the empty state");
  assert.equal(err.textContent, "");
});

test("an unreadable file says so, and is not shown as 'nothing scheduled'", async () => {
  for (const r of [{ ok: false, status: 500 }, { ok: true, status: 200, body: { schema: "something else" } }]) {
    const { box, err } = await render(r);
    assert.ok(err.textContent.startsWith("Could not read the published planting list"), err.textContent);
    assert.ok(!box.textContent.includes("No planting is scheduled"), "a failed read looks like an empty list");
  }
});

test("an upcoming planting is listed, and the empty state goes", async () => {
  const { box } = await render({ ok: true, status: 200, body: file([event({ expected: 40 })]) });
  const t = box.textContent;
  assert.ok(t.includes("Example planting") && t.includes("Quercus robur") && t.includes("40 trees"), t);
  assert.ok(t.includes("Upcoming"), t);
  assert.ok(!t.includes("No planting is scheduled"), t);
});

test("a closed planting is not offered, and a test event is not counted as a planting", async () => {
  const closed = event({ opens: new Date(Date.now() - 3 * day).toISOString(), closes: new Date(Date.now() - 2 * day).toISOString() });
  let t = (await render({ ok: true, status: 200, body: file([closed]) })).box.textContent;
  assert.ok(t.includes("No planting is scheduled yet") && !t.includes("Example planting"), t);

  const online = event({ id: "EVT-TEST-2", name: "Online test", requires: "code", test: true, codeHash: "0".repeat(64) });
  t = (await render({ ok: true, status: 200, body: file([online]) })).box.textContent;
  assert.ok(t.includes("No planting is scheduled yet"), "a test event hid the empty state");
  assert.ok(t.includes("Online test") && t.includes("plants no trees"), t);
});

/* ------------------------------------------------------------- the words */

test("/join sells nothing and promises nothing", () => {
  const suclu = duz.match(/\bprice\b|\byield|\bAPY\b|\bAPR\b|presale|token sale|\breward|\bearn|\bprofit|\breturns?\b|buy (SAPN|\$SAPN|the token)/gi) ?? [];
  assert.deepEqual(suclu, [], "sales language on /join: " + suclu.join(", "));
  assert.deepEqual(duz.match(/\binvest\w*/gi), ["investment"], "'investment' may appear only in 'not an investment'");
  assert.ok(duz.includes("not an investment"));
  assert.ok(duz.includes("Joining a planting costs nothing"));
});

test("/join writes the brand as Sapling Network and links no Telegram group", () => {
  assert.deepEqual(duz.match(/\bSapling\b(?! Network)/g), null, "'Sapling' on its own");
  assert.ok(!/t\.me\/|telegram\.(me|org)\//i.test(ham), "a Telegram link: the group is not open");
  assert.ok(ham.includes('href="' + DISCORD + '"'));
});

test("/join is built, in the menu and so in the sitemap", () => {
  assert.match(readFileSync(join(KOK, "build.py"), "utf8"), /SUBPAGES = \[[^\]]*"join"/);
  assert.match(readFileSync(join(KOK, "nav.py"), "utf8"), /\("Join a planting", "\/join\/"/);
});
