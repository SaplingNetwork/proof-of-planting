/**
 * Reading certificates from the DAS indexer, the one way the scripts and the
 * desk do it.
 *
 * WHY A FAILURE MUST STOP THE RUN
 * -------------------------------
 * Every minting path works out what is owed as
 *
 *     owed = trees paid for  -  certificates already held
 *
 * so "held" is the brake. If the indexer is down, rate-limited or answers with
 * an error, the old readers counted the wallet as holding 0, and a run, or a
 * press of the desk's mint button, would mint every certificate a second time.
 * The desk did this on purpose ("fails soft") to keep the panel usable. A count
 * that cannot be read is now an error, never a zero.
 *
 * WHY EVERY PAGE IS READ
 * ----------------------
 * One searchAssets call returns at most 1,000 assets, and wallets collect spam
 * compressed NFTs. A buyer whose certificates sit past the first page would be
 * counted short and minted again.
 *
 * No Node imports: the desk bundles this file (src/desk-bundle.ts).
 */

export class DasError extends Error {}

type FetchLike = (url: string, init: { method: string; headers: Record<string, string>; body: string }) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

const PAGE = 1000;
/** 100,000 assets in one wallet is past anything real; a loop that long is a bug or an attack. */
const MAX_PAGES = 100;

/** Every asset a DAS searchAssets query matches, all pages. Throws DasError on anything it cannot read. */
export async function searchAll(dasUrl: string, params: Record<string, unknown>, fetchFn: FetchLike = (u, i) => fetch(u, i) as unknown as ReturnType<FetchLike>, pageSize = PAGE): Promise<unknown[]> {
  const out: unknown[] = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    let res;
    try {
      res = await fetchFn(dasUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: "sapling", method: "searchAssets", params: { ...params, limit: pageSize, page } }),
      });
    } catch (e) {
      throw new DasError(`the certificate index could not be reached (${(e as Error)?.message ?? e})`);
    }
    if (!res.ok) throw new DasError(`the certificate index answered HTTP ${res.status}`);
    let json: { error?: { message?: string }; result?: { items?: unknown } };
    try { json = (await res.json()) as typeof json; } catch { throw new DasError("the certificate index did not answer with JSON"); }
    if (json?.error) throw new DasError(`the certificate index refused: ${json.error.message ?? JSON.stringify(json.error)}`);
    const items = json?.result?.items;
    if (!Array.isArray(items)) throw new DasError("the certificate index answered without a list of assets");
    out.push(...items);
    if (items.length < pageSize) return out;
  }
  throw new DasError(`more than ${MAX_PAGES * pageSize} assets in one query; stopping rather than guessing`);
}

/** A Sapling tree certificate, by name ("… Tree 12"). */
export function isCertificate(asset: unknown): boolean {
  const name = (asset as { content?: { metadata?: { name?: unknown } } })?.content?.metadata?.name;
  return typeof name === "string" && /Tree \d+/.test(name);
}

/** How many certificates `owner` holds now. Throws DasError rather than ever answering 0 for "could not tell". */
export async function certificatesHeld(dasUrl: string, owner: string, fetchFn?: FetchLike): Promise<number> {
  if (!owner) throw new DasError("no wallet to count certificates for");
  const items = await searchAll(dasUrl, { ownerAddress: owner, compressed: true }, fetchFn);
  return items.filter(isCertificate).length;
}
