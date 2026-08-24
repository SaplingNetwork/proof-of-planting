import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { transformSync } from "esbuild";

/* Every script has to parse, checked with a real parser.
   ----------------------------------------------------
   desk.ts shipped twice with a string literal broken across two lines, and
   both times it was found only when someone tried to start it — which is the
   moment they wanted to publish a planting.
 *
   The first version of this test used `node --check`, and that is why the
   second one got through: with --experimental-strip-types it returns 0 for a
   file containing an unterminated string. esbuild actually parses, so it
   catches what the runtime would.
 *
   Parsing needs no network, no keys and no chain, and takes milliseconds. */
const dir = "scripts";
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".ts"));

test("there are scripts to check", () => {
  assert.ok(files.length > 0, "no scripts found — is the path right?");
});

for (const f of files) {
  test(`${f} parses`, () => {
    const source = fs.readFileSync(path.join(dir, f), "utf8");
    assert.doesNotThrow(
      () => transformSync(source, { loader: "ts", format: "esm" }),
      `${f} does not parse`,
    );
  });
}

test("the check would catch a string broken across lines", () => {
  /* The test that cannot fail is worth nothing, so here is the exact bug it
     exists to catch, proving it still fails. */
  assert.throws(() => transformSync('const a = "broken\nstring";', { loader: "ts" }));
});
