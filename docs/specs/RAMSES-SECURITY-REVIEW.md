# Launches into Ramses: security review

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Branch `ramses`, Dec 5, 2026. Reviewer: Claude (internal review, not an audit). Step 3 of the pipeline (D-21): built
and tested on the branch, reviewed on the branch, then testnet and a testnet review, then mainnet only with Bob's
approval.

**In scope:**
- `contracts/src/CloakRamsesSeeder.sol`: new.
- Router V5's concentrated-liquidity (CL) route:
  - `contracts-gloam/src/CloakRoutePools.sol`, `CloakRouterSettings.sol` and `CloakRouterV5.sol`;
  - the one-word change in `CloakLaunchSwapV4.sol` (`receive` made `virtual`).
- The Ramses premium factory deployment: the same `CloakPremiumFactory` code, built with the seeder.
- The SDK, keeper and site changes that read and trade Ramses launches.

**Out of scope:**
- Ramses' own contracts: the factory, pools, position manager, quoter and WHYPE. They are audited by Consensys (Aug
  2024) and Code4rena (Oct 2024), and are trusted here as deployed.
- Gloam's vault and circuits.

**Tests behind this review:**
- `contracts/test/CloakRamsesSeeder.t.sol`: 19 tests.
- `contracts/test/RamsesLaunch.t.sol`: 4.
- `contracts-gloam/test/RouterV5Ramses.t.sol`: 40, including the 29 router tests run against Ramses.
- `e2e-gloam/part32-ramses-launch.mjs` (retired, `e2e-gloam/RETIRED.md`): the whole public and private flow, on a fork of Elysium mainnet against Ramses'
  real contracts.

All contract suites pass on the branch:
- `contracts`: 192 tests.
- `contracts-gloam`: every suite. The governor's invariant suite, untouched here, was run on its own at 32 runs.
- `contracts-v4`: 327 tests. Its router tests link router V5's library at a fixed address (foundry.toml).

## Summary

| # | Finding | Severity | Status |
|---|---|---|---|
| R-1 | Stray funds sent to the seeder could strand a settlement for good | High | **Fixed** (this review) |
| R-2 | A pool made early with many tiny positions could run the move out of gas, so the launch opens without a market | Medium | **Fixed**: the next fee tier (Bob, Dec 5) |
| R-3 | HYPE routes through Ramses would have used the wrong WHYPE | High (would not work) | Fixed before review |
| R-4 | The SDK read Ramses launches as v4 launches | Medium (wrong reads, not funds) | Fixed before review |
| R-5 | The seeder's price conversion used a wrong square root | High (would not work) | Fixed before review |
| R-6 | Ramses' admin powers over a launch's pool | Trust assumption | Documented |
| R-7 | No anti-snipe fee on Ramses launches | Design | Documented |
| R-8 | Notes on the rest | Info | |

## R-1. Stray funds could strand a settlement (High, fixed)

**What happened.** `seed()` handed back everything it held after trying to open the pool. It also worked out
`hypeUsed = msg.value - left` and `tokensUsed = tokenAmount - left`.

Anything already in the seeder counted as "left":
- HYPE forced in (`selfdestruct` can send HYPE to any contract, whatever its `receive` says);
- WHYPE, or the launch's own tokens, sent in before settlement.

**The impact.**
- If Ramses refused the pool, the subtraction underflowed, `settle()` reverted, and every retry reverted the same way.
  The auction was stuck with every bidder's deposit.
- If the pool opened, the stray HYPE was paid out to the auction instead.

**The fix.** `seed()` snapshots its HYPE, WHYPE and token balances on entry. It hands back only what arrived during this
call, and never more than came in (`_over`). Anything there before stays put, held fees included.

**Tests:**
- HYPE is forced in, and WHYPE and tokens are sent in, in both outcomes, plus a fuzzed version.
- The no-market test failed with an arithmetic underflow on the old code, and passes now.

## R-2. Gas griefing of the move (Medium, fixed)

**What can happen.** Anyone can create a launch's pool before settlement, so the seeder first moves such a pool to the
clearing price by swapping (spec, section 2). That swap's gas grows with every initialized tick it crosses.

The attack:
1. Create the pool far from the clearing price.
2. Mint a few hundred tiny positions on ticks along the path.
3. The move then needs more than the attempt's 15M gas cap.
4. The attempt fails, and the launch settles **without a market**: its pool tokens are burned and the pool's HYPE goes
   to the creator.

**Nothing is lost:**
- Bidders get their tokens and refunds, and nothing is stuck.
- The design already chose "settle without a market" over "never settle" (R-1).

But a token with no pool is a bad launch. A rough estimate puts the attack at a few hundred position mints, well under
a dollar of gas on Elysium. This needs a fork test to confirm the number.

**Options, for Bob:**
1. **Fall back to the next tier.** If the 2% pool can't be opened, try 1%, then 3%, then 5%. That's cheap to build, and
   an attacker would have to grief every tier.
2. **Only move a little.** Cap the ticks the move may cross. Past the cap, open at the next tier (as option 1).
3. **Keep it as is, and document it.** The risk is a launch without a pool, never lost funds.

**Decided (Bob, Dec 5): option 1. Built.**
- The seeder tries tick spacings 200, 100, 300 and 500 in order (2%, 1%, 3%, 5%), each its own pool, each attempt
  with 7M gas.
- A fresh pool takes about 5.6M, and four attempts stay inside a transaction's 32M.
- `seed` needs all four attempts' gas left before it starts, so a caller still can't force a fallback by sending too
  little.
- A full-range position uses the furthest multiple of each tier's spacing.

**The test** (`test_griefed2PercentPool_opensInTheNextTier`):
1. The 2% pool is made first at 1000x the price.
2. It gets a tiny position on each of 340 steps towards the clearing price.
3. The 2% attempt runs out of gas once.
4. The launch opens in the 1% pool at exactly the clearing price.

To stop a launch for good, an attacker now has to grief all four tiers, losing money on each.

`part32` still passes end to end with the fallback in place: settlement uses about 6.2M gas, though it needs about
28.3M available.

## R-3. The router wrapped HYPE with the wrong WHYPE (fixed before review)

Elysium has two WHYPE contracts: Cloak's own, the router's `weth`, and the standard one Ramses pools pair with. The
parked CL route wrapped and unwrapped with the router's own. So every HYPE route through Ramses would have been
refused, and a HYPE payout refused by the router's `receive`.

How it works now:
- **The settings:** each CL factory is approved together with the wrapped HYPE its pools use (`clWrappedNative`). Adding
  a factory waits 3 days in public.
- **The routing library:** it wraps and unwraps with that WHYPE.
- **The router:** it takes HYPE from that WHYPE only during that route's final unwrap. A storage slot is set just before
  the unwrap and cleared right after. It's read inline, so it fits a 2,300-gas stipend.

A factory approved without a WHYPE carries no HYPE routes. Tests check that stray HYPE is refused, from anyone and from
Ramses' WHYPE outside an unwrap.

## R-4. The SDK read Ramses launches as v4 launches (fixed before review)

There were two places:
- `getAuction` recognised a v4 launch by its seeder refusing timed locks. The Ramses seeder refuses them too. Ramses
  launches now show as `pool: "ramses"`, recognised by the seeder that names a Ramses factory.
- The private markets accepted the premium hook's `keyFor(token)`, which builds a key for any token, listed or not. Now
  the Ramses seeders are checked first, and a hook's key is used only if that hook lists the token (`poolIdOf`).

Part 32 caught the second one.

## R-5. Price conversion (fixed before review)

The seeder's square root left a term out, so every price came out "out of range". The fork tests caught it before any
deploy. Each test now checks the opened price against the clearing price exactly.

## R-6. What Ramses' admin can do to a launch's pool (trust assumption)

Cloak can't stop Ramses' admin (the AccessHub, its timelock and its multisig) from doing any of these:
- **Changing the pool's fee** (the `SWAP_FEE_SETTER` role).
- **Putting a gauge on the pool.** Its swap fees then go to Ramses voters, and the position earns RAM rewards instead.
  `collectRewards` claims those and splits them 80 / 20 like fees.
- **Changing the fee split or the tick spacings** on offer.

What can't happen:
- **Nobody can take the liquidity.** The position NFT stays in the seeder for good, the seeder has no function that
  moves it, and its pools and positions are non-custodial (Ramses' docs).
- **Anything Ramses' admin does to the position manager or pools themselves** is outside Cloak's control.

This is listed on /security for each Ramses contract, and in the create page's "i".

## R-7. No anti-snipe fee (design)

Ramses pools have no hooks, so the opening fee that makes sniping a Cloak v4 listing expensive doesn't exist there. The
sealed auction already sets the price, so the window is narrower than on a bonding curve. But it exists, and the create
page's "i" says so.

## R-8. Notes on the rest

**The seeder's guard rails:**
- Only the factory's auctions can call `seed`, once per token.
- `setFactory` can be called once, by the deployer. Until it's set, settlement would revert. The deploy path sets it at
  once and reads it back, before any launch can be made.
- The attempt runs in a self-call with a fixed 15M gas.
- `seed` requires 15.3M gas left, so a caller can't force the no-market outcome by sending too little: a low-gas
  `settle` just reverts and can be sent again. A settlement uses about 6.2M.

**The move:**
- Every trade in it is at a price better than the clearing price for the launch: it buys tokens below it, or sells them
  above it.
- Its budget is half of either side.
- The swap callback pays only the one pool the seeder is swapping with, at that moment.

**Fees:**
- `collectFees` and `collectRewards` are open to anyone and guarded against re-entry.
- Reward tokens are the caller's choice, but can't be the launch token or WHYPE. A bad token can only move itself.
- HYPE a recipient refuses is held for it (`claimHeldFees`), and never refunded to a later launch.

**Settings:** the router's settings change only through the 3-day public timelock (D-16). Removing a factory is instant
and also clears its WHYPE.

**Off-chain:**
- **SDK:** quotes come from Ramses' own quoter. Trades are exact output with the usual 1% allowance. A trade refused
  for a moved price leaves the balance untouched, as tested on the mainnet fork.
- **Keeper:** it admits Ramses launches to launch vault 2 only because the vault lists the Ramses factory. A vault that
  doesn't list it is left alone (tested).

## Before testnet

- **R-2 is fixed and tested.**
- **Testnet, for the Ramses part:** Ramses has no testnet deployment, and their licence rules out deploying their code
  ourselves. **Bob, Dec 5:** until they have one, the testnet step for Ramses launches runs on a fork of mainnet, against
  Ramses' real mainnet contracts. That's `part32`, and the fork tests here. Everything else in this branch (router V5's
  settings, the SDK, keeper and site) goes to testnet as usual.
- **Then the testnet security pass** (D-21).
