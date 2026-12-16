# Proof-of-Planting

An open standard for anchoring physical-world planting evidence on Solana.

## The problem

In 2023, investigations into the largest voluntary carbon certifier found that
roughly 90% of its rainforest offset credits were, in the reviewers' assessment,
worthless. Not because the trees were priced wrong — because nobody outside the
issuing body could check whether the claimed work had happened at all.

The market's response has been to demand better paperwork from the same
institutions. That does not fix the underlying shape of the problem: the
evidence lives with the party that benefits from it being believed.

## What this does

Proof-of-Planting moves the evidence somewhere the issuer cannot quietly
revise it.

A **batch** is one planting event — some trees, one place, one day, and the
files that show it happened. The batch record is published as JSON. Its
canonical hash is written to Solana. Each tree gets a compressed NFT
certificate that points back to the batch.

Verification is then something a stranger can do without trusting anyone:

1. Fetch the published record and the evidence files it references.
2. Re-compute the sha256 of each file, compare with the record.
3. Re-compute the canonical hash of the record, compare with the chain.

If the issuer edits a photograph, swaps a certificate, or changes the tree
count after the fact, the hashes stop matching and anyone checking can see it.

**What this does not do.** It does not prove the trees are still alive, that
the species is suited to the site, or that the photograph shows what its
caption claims. It proves that a specific set of files was committed to at a
specific time and has not changed since. That is a narrower claim than the
carbon market usually makes, and it is one that actually holds.

## Design notes

**No custom on-chain program.** Batches and certificates use Metaplex
Bubblegum. Writing an unaudited program to carry other people's records would
add risk without adding capability.

**Canonical JSON.** `{"a":1,"b":2}` and `{"b":2,"a":1}` mean the same thing and
hash differently, so records are serialised deterministically — sorted keys, no
insignificant whitespace — before hashing. A published record can be
reformatted without breaking verification, but not altered.

**Evidence is required.** A record with no photograph is rejected by the
schema. A record that proves nothing should not be expressible.

**Honest precision.** `location.precision` distinguishes `tree`, `plot`,
`site` and `region`. Most plantings genuinely have one coordinate for the whole
site, and the schema makes saying so easy rather than making overclaiming easy.

## Status

Running on Solana devnet end to end; mainnet holds one sponsorship record and
no planted trees yet. The first witnessed planting is the next milestone.

| Component | State |
|---|---|
| Batch record schema + validation | ✅ |
| Canonical hashing | ✅ |
| Batch anchoring on Solana | ✅ `scripts/anchor-batch.ts` |
| Per-tree cNFT certificates (Bubblegum) | ✅ `scripts/fulfill-orders.ts`, devnet |
| Evidence storage on Arweave | ✅ `scripts/upload-evidence.ts` |
| Public verification page | ✅ [sapling.network/verify](https://sapling.network/verify/) |
| Field capture app (GPS track, hashed photos) | ✅ closed beta, Android |
| Order rule shared by scripts, desk, site and app | ✅ `src/order.ts`, `src/order-book.ts` |
| First witnessed planting on mainnet | planned, 2026–27 season |

## Running it

Requires Node 22.12 or newer: the TypeScript sources run directly (`--experimental-strip-types`), no build step.

```bash
npm ci
npm test
```

A few test files check this standard against the project's other repositories (the website, the
field app, local batch records), which are not public. In a clone of this repository those files
are not run, and `npm test` lists them by name before and after the run rather than counting them
as passed.

## Repository layout

| Path | What's in it |
|---|---|
| `src/schema.ts` | The batch record type and its validation rules |
| `src/hash.ts` | Canonical serialisation and file hashing |
| `scripts/` | Command-line tools for building and checking records |
| `test/` | Tests, run with Node's built-in runner |

## Licence

MIT. The point of a verification standard is that other people can use it.
