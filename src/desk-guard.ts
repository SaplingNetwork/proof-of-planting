/**
 * Which requests the local desk (scripts/desk.ts) answers on /api/.
 *
 * Listening on 127.0.0.1 keeps other machines out, not other websites. A page
 * on any site, open in the same browser, can send a "simple" POST to
 * http://localhost:8787 — no preflight, the response unreadable to it but the
 * side effect done: a deploy, a file written. And a site whose DNS name is
 * re-pointed at 127.0.0.1 can even read the answers (DNS rebinding).
 *
 * Three checks close both:
 *   Host          must be localhost or 127.0.0.1 on the desk's port — a
 *                 rebinding page sends its own hostname here;
 *   Origin        when the browser sends one, it must be the desk itself;
 *   Content-Type  a POST must be application/json, which a cross-site page
 *                 can only send after a preflight the desk never approves.
 *
 * Found 3 Oct 2026 while adding the beta testers tab, which writes a file
 * with personal data; the older endpoints (publish, mint, refund) had the
 * same opening.
 */

export interface DeskRequest {
  method: string;
  host: string | undefined;
  origin: string | undefined;
  contentType: string | undefined;
}

export function deskAllows(r: DeskRequest, port: number): { ok: true } | { ok: false; why: string } {
  const hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
  if (!r.host || !hosts.includes(r.host.toLowerCase())) return { ok: false, why: `host ${r.host ?? "(none)"} is not the desk` };
  if (r.origin != null && !hosts.map((h) => `http://${h}`).includes(r.origin.toLowerCase()))
    return { ok: false, why: `requests from ${r.origin} are not accepted` };
  if (r.method !== "GET" && r.method !== "HEAD") {
    const type = (r.contentType ?? "").split(";")[0].trim().toLowerCase();
    if (type !== "application/json") return { ok: false, why: "the desk only accepts JSON posts" };
  }
  return { ok: true };
}
