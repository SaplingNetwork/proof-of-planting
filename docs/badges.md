# Badges as non-transferable Token-2022 mints

Status: design and pure core, devnet only. Code: `src/badge-token2022.ts`,
tests: `test/badge-token2022.test.ts`, plan/simulate: `scripts/badges-token2022.ts`
(`DRY_RUN=1` only; it cannot send). The existing badges (`scripts/mint-badges.ts`,
MPL Core assets with a permanent freeze) are unchanged; this path is additional.

## What a badge is

A badge is a fact about a wallet, made visible in that wallet. It is one
Token-2022 mint per badge per wallet:

- decimals 0, supply exactly 1, minted to the wallet's associated token account;
- the **NonTransferable** extension: the holder can burn it but cannot move it;
- **MetadataPointer** pointing at the mint itself, and the **TokenMetadata**
  extension carrying name, symbol (`SAPB`) and a URI to one JSON file per badge;
- no freeze authority, and no close authority, so the mint can never be closed
  and its address never reused;
- the mint authority is set to None in the same transaction that mints the one
  token, so no second token can ever exist.

Everything is one transaction of about 815 bytes and 33,000 compute units (checked by
simulation on devnet). It lands whole or not at all. Rent is about 0.0013 SOL
per badge plus about 0.002 SOL for the wallet's token account. The issuer pays
both, and they cannot be recovered.

## Badges in the MVP

| id | name | earned by |
|---|---|---|
| `copse` | Sapling Copse | 10 evidenced trees |
| `woodland` | Sapling Woodland | 100 evidenced trees |
| `forest` | Sapling Forest | 1,000 evidenced trees |
| `planter` | Sapling Planter | joining a witnessed planting through the field app |

The tree thresholds are `TIERS` in `src/badge.ts`, so the two paths share one
set of thresholds.

**Evidenced trees** = min(trees the wallet paid for on-chain, certificates our
trees minted to it). The second number comes from `src/mint-history.ts` (K1). It is
"minted to", not "held", because a badge records what was funded and evidenced,
and that stays true after a certificate is given away. The Core path still
uses "held". See the open decisions below.

**Witnessed planting** uses the leaderboard's rule (`tally` in `src/community.ts`),
and a test checks that the two agree. The rule: a sealed package signed by the capturer and accepted by
the event rule (`authorize`). At a lead event that means a lead signs off on site.
At a Senior task it means an elected member recorded it. Test events count for
nothing. The packages are verified first, the same as for the leaderboard.
Leads who only signed others off do not earn it.

## Who can mint

Only the **issuer** key can mint. It is the fee payer, the mint authority until
the authority is revoked, the TokenMetadata update authority (unless locked),
and the base of the address derivation below. No program of ours is involved,
and no user money is touched.

## "Already issued" comes from the chain

The mint address is derived, not random:

    seed    = hex(sha256("sapling-badge/v1|<badge id>|<wallet>"))[0..32]
    address = createWithSeed(issuer, seed, Token-2022)

**Why derivation and not scanning the wallet.** Scanning a wallet's Token-2022
accounts answers "what does it hold". A holder can burn a badge, and an index can
lag a fresh mint. Both cases would answer "not held" and the badge would be
minted again. K1 fixed this same error for certificates. A derived address
answers "was it ever issued" with one `getAccountInfo`, and:

- a rerun owes nothing, because every issued badge is found at its address;
- a race or an interrupted run cannot double-issue, because the second
  transaction fails on-chain when `allocateWithSeed` finds the account
  already allocated;
- nobody else can occupy the address, because only the issuer can allocate an
  address derived from its own key;
- a burned badge is still "issued" (supply 0) and is not re-issued.

The account is created with `transfer + allocateWithSeed + assignWithSeed` and not
with `createAccountWithSeed`. `createAccount` refuses an address that already has
lamports, so a single lamport sent there by anyone would block that badge
forever. `allocate` accepts an empty pre-funded account and still refuses one
that already holds data.

`classifyBadgeAccount` checks the account it finds against the badge layout. It
must be a NonTransferable mint with exactly the three extensions above,
decimals 0, no mint or freeze authority, and a supply of 0 or 1. Anything else
at our own address stops the run so that a person can look at it. An RPC read
that fails is an error, never "not issued".

Consequence: **the derivation is bound to the issuer key.** If the key is
rotated, every badge address changes. A rotation must keep checking the old
issuer's addresses before it mints from the new one.

## What a badge says, and does not say

It says that this wallet reached this milestone (the threshold, not an exact
count), or that it planted at a witnessed event. The metadata states plainly that
the badge has no monetary value, carries no yield, claim or redemption, is not
a carbon credit, and cannot be transferred. A badge is not a reward, not a
security and not a receipt. It cannot be sold, so there is no market price
that could make it look like one.

## Safeguards and their tests

Each safeguard below was broken on purpose and a test went red (27 mutations,
none survived): NonTransferable dropped, mint authority not revoked, two tokens
minted, freeze authority set, decimals non-zero, `createAccountWithSeed` used,
pre-funded lamports ignored, wallet or badge left out of the seed, an unreadable
count turned into 0, `planted` defaulting to false, issued badges not
subtracted, an unknown issued id ignored, test events or unauthorised packages
counted, the classifier accepting another owner, a mint authority, a freeze
authority, a wrong extension set, a system account with data, or a supply above
one, a metadata pointer authority set, zero rent allowed, a name mismatch
allowed, `lockMetadata` ignored, a wrong allocation size, and the disclaimer
removed. The instruction bytes are also compared with `@solana/spl-token`'s own
builders when that package is installed (it arrives with `@ardrive/turbo-sdk` and
is not a dependency here). Without it those tests are skipped and say so.

## Open decisions (founder)

1. **Names, wording and art** for the four badges, including whether `planter`
   is one badge per wallet or one per event. The derivation supports per-event
   ids such as `planted:EVT-…`.
2. **Mainnet issuer key custody.** The issuer signs every badge, so it is a hot key.
   The recommendation is a dedicated key that holds only a small SOL float and
   has no other authority. A leak lets someone mint badges, but cannot move money or certificates.
3. **Metadata update authority.** Keep it with the issuer, so URIs can be fixed if
   the domain changes, or set it to None at issue (`lockMetadata`).
4. **One badge path for mainnet.** Either retire the Core path, or make the new
   script treat a held Core badge of the same tier as issued, so that no wallet gets two.
   Also decide whether funded tiers count "minted to" (this path) or "held" (Core path).
5. **Publishing** `badges/t22/<id>.json` and the images on the site before any
   real mint. A URI is permanent once it is on-chain.
