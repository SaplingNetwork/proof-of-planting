/* Masa: baska bir sitenin acik sekmesi masaya yayin, basim ya da dosya yazdiramiyor. */

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { deskAllows } from "../src/desk-guard.ts";

const ok = { method: "POST", host: "localhost:8787", origin: "http://localhost:8787", contentType: "application/json" };

test("the desk's own page is answered", () => {
  assert.equal(deskAllows(ok, 8787).ok, true);
  assert.equal(deskAllows({ ...ok, host: "127.0.0.1:8787", origin: "http://127.0.0.1:8787" }, 8787).ok, true);
  assert.equal(deskAllows({ ...ok, method: "GET", origin: undefined, contentType: undefined }, 8787).ok, true);
});

test("a post from another site is refused", () => {
  assert.equal(deskAllows({ ...ok, origin: "https://evil.example" }, 8787).ok, false);
  // The form-style post a page can send without a preflight.
  assert.equal(deskAllows({ ...ok, origin: undefined, contentType: "text/plain" }, 8787).ok, false);
  assert.equal(deskAllows({ ...ok, contentType: undefined }, 8787).ok, false);
});

test("a rebinding page, which arrives with its own host name, is refused", () => {
  assert.equal(deskAllows({ ...ok, host: "evil.example:8787", origin: "http://evil.example:8787" }, 8787).ok, false);
  assert.equal(deskAllows({ ...ok, method: "GET", host: "evil.example:8787", origin: undefined }, 8787).ok, false);
  assert.equal(deskAllows({ ...ok, host: "localhost:9999" }, 8787).ok, false);
});

test("desk.ts checks every /api/ request before answering it", () => {
  const desk = readFileSync(join(dirname(fileURLToPath(import.meta.url)), "..", "scripts", "desk.ts"), "utf8");
  const guard = desk.indexOf("deskAllows(");
  const firstRoute = desk.indexOf('url.pathname === "/api/');
  assert.ok(guard > 0 && guard < firstRoute, "the guard must come before the first /api/ route");
});
