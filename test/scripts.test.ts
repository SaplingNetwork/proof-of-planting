import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

/* Every script has to parse.
   ------------------------
   desk.ts shipped with a string literal broken across two lines and was only
   discovered when someone tried to start it. A syntax error in an operator
   script is not a small thing: it is found at the moment the operator wanted
   to publish a planting, which is the worst possible time.

   Checking is cheap — the parse costs milliseconds and needs no network, no
   keys and no chain. */
const dir = "scripts";
const files = fs.readdirSync(dir).filter((f) => f.endsWith(".ts"));

test("there are scripts to check", () => {
  assert.ok(files.length > 0);
});

for (const f of files) {
  test(`${f} parses`, () => {
    const r = spawnSync(process.execPath,
      ["--experimental-strip-types", "--check", path.join(dir, f)],
      { encoding: "utf8" });
    const out = ((r.stdout ?? "") + (r.stderr ?? "")).trim();
    assert.equal(r.status, 0, `\n${out}`);
  });
}
