# Cloak's new code: security review

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Written Dec 4, 2026, on `continuous-innovation`, by reading every line of the new code against what it is meant to do,
the tests that cover it, and the contracts as deployed on Elysium testnet. This is Cloak's own review. It is not an
outside audit and doesn't replace one (`docs/AUDIT-SCOPE.md`). Who may call what is in `ACCESS-REVIEW.md`, which this
review builds on.

## What was reviewed

| Area | Code |
|---|---|
| Router V5 | `contracts-gloam/src/CloakRouterV5.sol`, `CloakRouterSettings.sol`, `CloakDelayed.sol`, `CloakQuoterV5.sol` (and what they inherit from `CloakLaunchSwapV4` and `CloakLaunchSwap`) |
| The new vaults | `CloakLaunchVault2.sol`, `CloakEcosystemVault2.sol` (Gloam's `ShieldPoolCore` unchanged underneath) |
| Premium auctions | `contracts/src/CloakPremiumConfig.sol`, `CloakPremiumFactory.sol`, `CloakAuctionPremium.sol`, `CloakDropPremium.sol`, `CloakEscrowDropPremium.sol`, `CodeStore.sol`, and the holder gate they use (`CloakFundsGate`) |
| The buyback job | `services/keeper/buyback.mjs` and its setup in `services/keeper/index.mjs` (the contract, `CloakBuyback`, was reviewed Dec 2) |
| Relay | `apps/web/api/relay-quote.js`, `apps/web/api/bridges.js`, `packages/sdk/src/bridge/relay.ts` |
| SDK private flows | `packages/sdk/src/core/gloamPrivate.ts` (holder bids, drop bids), `gloamBids.ts`, `launchVault.ts` (finishing drop bids), `routerV5.ts`, `drops.ts`, `cloak.ts` |

Out of scope: Gloam's vault and circuits (Gloam's audit), `vendor/gloam` (never edited), and `CloakBurner`,
`CloakBuyback` and `CloakGovernor` themselves (Dec 2).

## Summary

No critical, high or medium findings. Two low findings: S-1 is fixed in code (Dec 4), S-2 is an open question for Bob. The rest are notes for how the
contracts are run, and none needs a code change. Four issues found earlier in this round are already fixed (listed at
the end).

| # | Severity | Finding | Status |
|---|---|---|---|
| S-1 | Low | The relay quote endpoint lets anyone spend Cloak's Relay API key | Fixed in code; the firewall rule goes in with the key |
| S-2 | Low | The buyback's hidden hour shows on chain about 30 minutes early | Open question (kept for later, Bob) |
| S-3 | Note | Router V5's V2 routes may pass through any token paired by an approved factory | By design, bounded |
| S-4 | Note | Ecosystem vault 2 could list a launch token before its launch settles | Rule for whoever lists |
| S-5 | Note | A holder bid links the bid account to the $CLOAK notes it proved with | Documented, by design |
| S-6 | Note | Premium settings: a new queued change replaces the one waiting and restarts its clock | By design |

## Findings

### S-1 (Low): the relay quote endpoint lets anyone spend Cloak's Relay API key

`/api/relay-quote` adds Cloak's `RELAY_API_KEY` to any well-formed quote request delivered to Elysium. It has no rate
limit and doesn't check where the request comes from, so a script can call it as often as it likes and use up the
key's quota with Relay. Then the site's own bridge quotes fail until the quota resets. No money is at risk: the
endpoint only returns quotes, only copies a quote's own fields, only allows Elysium as the destination, caps the body at
4 KB, and the SDK checks every answer itself.

Today the key isn't set, so the endpoint uses Relay's keyless v1 quote and this doesn't apply. It applies once the key
is set (before Jan 9, for v1's retirement).

Fixed Dec 4 (Bob chose to fix it). The endpoint now answers only Cloak's own pages (a browser's POST always carries
`Origin`, and it must be the site's own host or an oncloak.xyz domain), and at most 30 quotes a minute per visitor on
each running instance. A script can fake `Origin`, and Vercel runs many instances, so the firm limit is a firewall rule,
set the day `RELAY_API_KEY` goes in:

- Vercel, the project, Firewall, Configure, New rule: name `relay-quote`, if Request Path equals `/api/relay-quote`,
  then Rate Limit, fixed window 60 seconds, 30 requests, keyed by IP, action Deny (429).

### S-2 (Low): the buyback's hidden hour shows on chain about 30 minutes early

The keeper picks the Saturday hour from a secret, so nobody can know it in advance. But the median the buy needs is
built from `observe()` calls in the `window` before the hour (testnet: 1,800 seconds, at most one sample per 300
seconds, 4 needed). Those calls are public, so a watcher who sees them start on a Saturday knows a buy is coming within
about 30 minutes. After the first buy, the next ones are `minGap` (one hour) apart, so they're predictable too.

What a front-runner can gain is small, because the contract bounds every buy: per buy and per day, price impact,
slippage, and the price against its recent median (a pushed price makes the buy refuse to run, and the keeper tries
again later). So this costs at most a little price on a buy that still runs.

Options: (a) accept it, since the contract's bounds are the real protection; (b) have the keeper also sample at
random times every Saturday, so samples alone don't say a buy is near; (c) add random minutes to the gap between buys.
(b) and (c) are keeper-only changes. I recommend (b), and (c) as well if the weekly budget grows.

**Kept as an open question (Bob, Dec 4)**: not changed for now. It is listed in `ACCESS-REVIEW.md`'s open questions.

### S-3 (Note): V2 routes may pass through any token paired by an approved factory

On a V2 route the router checks that each pair is the one its approved factory reports for its two tokens. It doesn't
check that the tokens in the middle of the route are listed anywhere, because V2 factories let anyone make a pair. A
route through a bad middle token (one that takes a fee on transfer, refuses transfers, or calls out during them) can at
most make that swap revert: the router measures what actually arrived (`ShortOutput` if short), never spends more than
the note brought in (`OverInput`), sends no calldata it was given, and `swap`, `claim`, `exit` and `rescue` are guarded
against reentry. The trader's money is safe either way.

Rule for running it: approve only well-known factories whose pairs are standard Uniswap V2 code, and fork-test each one
before queueing it (as `CloakRouterSettings` already says).

### S-4 (Note): ecosystem vault 2 could list a launch token before its launch settles

A launch's token exists from the moment the launch is created, and settles days later. Ecosystem vault 2 refuses a
token already in a launch vault, but only at the moment of listing, and launch vault 2 doesn't check ecosystem vault 2
when it admits a launch. So if Cloak listed a launch token in ecosystem vault 2 while its auction was running, the token
would end up in both vaults. The router would send its trades to the launch vault, and deposits in ecosystem vault 2
could still be withdrawn but not traded.

Only the guard's controller (the main wallet, later the Safe) can list, through a public 3-day queue, so this can only
happen by Cloak's own mistake. Rule: never queue a listing for a token from a Cloak launch factory. The listing script
can check this (`isAuction` on the premium factory, or the token's factory record) before it queues.

### S-5 (Note): a holder bid links the bid account to the $CLOAK notes it proved with

To get the premium, a bid's one-time account enters the sale's holder gate with a funds proof. The proof shows the
nullifiers of the $CLOAK notes behind it (as every Gloam funds proof does), so a watcher sees when those notes are later
spent, and can tie that later spend to the bid account. It doesn't show the amount, the owner's wallet, or the notes'
history. This is already in `docs/token/PREMIUM-BIDS.md`. A holder who cares can move their $CLOAK to fresh notes, in a
private transfer to themselves, after the bid is opened.

### S-6 (Note): a new queued premium change replaces the one waiting

`CloakPremiumConfig.queue` overwrites a change already waiting and starts its 3 days again, and `tighten` clears it.
Both are the owner's, both are public, and a change never touches a sale already created (sales copy the settings at
birth). Nothing to fix. Worth knowing when reading the config's events: only the last `Queued` before `Changed` counts.

## Checked and fine

**Router V5.**
- The vault for each asset comes from the vaults' own records, in a fixed order. No vault ever unlists a token, so a
  swap can't be pointed at another vault.
- The trade fee applies only on a sale from one of Cloak's vaults into Gloam's. It can never pass 1% (CloakTradeFee's
  hard bound), and a raise waits 3 days.
- V2 exact-output amounts are computed backwards from the reserves with each factory's recorded fee, and rounded up by
  one wei. Repeated tokens in a path are refused, and so are routes longer than the hop limit (capped at 3 whatever the
  settings say).
- The output is measured as a balance change, so tokens the router already holds for other swaps (leftovers owed to
  their owners) can never make up a short swap.
- The quoter runs the same walk inside the PoolManager and always reverts, so it holds nothing.

**Settings (CloakDelayed).**
- A change is the exact encoded call, whitelisted by selector and by length, and bounds-checked both when queued and
  when applied.
- It applies once, within 14 days after its 3 days, and anyone can apply it. The admin moves in two steps.
- Tightening is instant and can only tighten: `lowerMaxHops` refuses anything not lower, and `lowerLaunchCaps` refuses
  anything higher.

**Launch vault 2.**
- Admission is one-shot. It only admits a settled launch from a listed factory, and it refuses a token that already has
  limits.
- Caps can't pass the hard bounds fixed at deploy.
- Removing a factory is instant and stops admissions only. v2's factory was removed Dec 4, so it admits premium launches
  only.

**Ecosystem vault 2.**
- A token is recorded at the moment its first limit goes through the vault's 3-day timelock, after fixed checks: real
  code, 6 to 18 decimals, a sane supply, not in another Cloak vault, not listed by Gloam, and listings not paused.
- The checks only read.

**Premium auctions.**
- The holder price is the clearing score divided by (1 + boost), never under the creator's minimum or the drop's floor.
  A holder winner's price is never above its own bid, so refunds can't go negative.
- Payments round up and the gross rounds down, so the auction stays solvent.
- The merged public-and-holder walk is fuzzed against the plain auction and escrow sale (without holders, exactly the
  plain result), fuzzed for balanced books with holders, and tested where holder and public bids tie.
- The holder gate closes a second before bidding does. A holder's notes must stay unspent until the gate closes, or the
  bid counts as public. One set of notes can back only one bid account per sale, because the gate records nullifiers
  per gate and per vault.
- A holder bid on a drop can't also take the whitelist boost.

**CodeStore.**
- Each chunk is the runtime code of a contract that begins with STOP. Nobody can change it, and calling it does nothing.
- `create` rebuilds the creation code and deploys it as `new` would.
- Each factory's chunks are public (`codeChunks`), so anyone can check them against the source.

**The buyback job.**
- It can only call `observe`, `split` and `buy`. The contract bounds every buy, whatever the job does.
- The secret is `BUYBACK_SECRET`, or else a one-way hash of the keeper's key. It is never logged or published, and the
  status page says only "Saturday".
- The job runs only if the key is the contract's keeper. Below the minimum budget it skips the week, and it stops at
  Saturday's end.

**Relay.**
- The quote endpoint copies only a quote's fields and allows only Elysium as the destination. It logs and keeps
  nothing, and sends the referrer only with a key (a keyless quote with one gets a 401).
- The volume endpoint returns totals only, never who bridged.

**SDK private flows.**
- A holder bid uses one bid account and one HYPE note, and refuses up front if the largest note is too small.
- Winnings from private bids come back as the owner's notes, to the launch vault that lists the token (the second
  bids contract for premium launches).
- Drop and escrow winnings are forwarded from the escrow's own record of tokens (`tokensOf`), not from events.

## Tests behind this review

- **Unit, fuzz and invariant suites, all passing:** contracts 169, contracts-gloam 291, contracts-v4 327, SDK 68,
  MCP 7, and the web build.
- **All 14 anvil end-to-end runs in CI.**
- **Testnet forks with the live contracts and real proofs:** e2e parts 24 to 29, router V5's deploy rehearsal, and the
  launch vault 2 factory removal.

## Fixed earlier in this round (Dec 4)

- **Private bids on auctions of existing NFTs never forwarded the NFTs.** The SDK read Transfer events from the drop
  instead of the escrow's record. Fixed in `launchVault.ts`.
- **Premium launches' private winnings couldn't return privately.** The first bids contract is bound to launch vault 1.
  Fixed with a second bids contract on launch vault 2.
- **The launch page's "enable private trading" used the wrong vault for premium launches.** Fixed.
- **Launch vault 2 admitted v2's factory, and router V5's deploy script used a 0.5% vault fee.** Fixed
  (`ACCESS-REVIEW.md`, findings 5 and 7).

## Before mainnet

- Set the firewall rule for S-1 with the Relay key. Decide S-2.
- Redo this review on whatever changes before mainnet.
- An outside audit of the premium auctions, router V5 and the new vaults. Add them to `docs/AUDIT-SCOPE.md`'s next
  scope.
