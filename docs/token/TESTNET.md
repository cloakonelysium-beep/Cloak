# $CLOAK on Elysium testnet: runbook and battle-test checklist

Status: **deployed Dec 3, 2026** (block 33657728, 0.101 test HYPE), every read-back check passed. Premium settings and
the premium drop factory are deployed too (`deployments/elysium-testnet-premium.json`). Battle-test round 1 (the burner
and the buyback): 16 of 16 passed (section 6). **tCLOAK is listed in the test vault** (Dec 6, 12:10 UTC, block 34461888,
`0x3318e2f6…`): 2,500,000 per deposit, 200,000,000 in all. The governance and holder-proof checks can run now.
Decisions: D-05 (testnet first), D-08 (battle-tested before `main`).

## 1. What gets deployed

| # | Contract | Why | Notes |
|---|---|---|---|
| 1 | `TestCloak` | testnet's $CLOAK | 500M to the main wallet, the rest from the faucet (100,000 a day per address) |
| 2 | Queue `TestCloak`'s listing in Cloak's test vault | private balances need it | **3-day public queue** (the vault's own rule, as on Gloam's mainnet vault). Queued first, executed 3 days later |
| 3 | A native HYPE / tCLOAK v4 pool, no hook, 0.3% | the buyback's market | seeded from the main wallet |
| 4 | `CloakBurner` | burns | no owner |
| 5 | `CloakBuyback` | revenue in, buys and burns | settings in `docs/token/BUYBACK.md` section 5 (testnet column); treasury and keeper = the main wallet at first |
| 6 | `CloakGovernor` | private voting | guardian = the main wallet; deposits scaled down for testnet; a cap on what it holds |
| 7 | The keeper's jobs | samples every 5 minutes, a daily buy at a random time, relaying governance actions | `services/keeper` |
| 8 | The governance and token pages | for testers | testnet.oncloak.xyz |

Every address goes into `deployments/elysium-testnet-token.json` and the SDK's testnet entry, and into section 4 here.

## 2. How to run it

Config: `deployments/elysium-testnet-token.input.json`. Script: `e2e-gloam/deploy-token.mjs`.

```
node e2e-gloam/deploy-token.mjs --config deployments/elysium-testnet-token.input.json --rehearse
NODE_USE_ENV_PROXY=1 node e2e-gloam/deploy-token.mjs --config deployments/elysium-testnet-token.input.json
```

The rehearsal runs on a local fork of testnet as the main wallet (no key needed), checks every setting read back from
the chain, then jumps 3 days, executes the listing, and runs one buyback round (revenue, split, samples, a keeper buy,
the burn). **Rehearsed Dec 2, 2026: every check passed** (block 33433101): 8 read-back checks, the listing after 3 days,
the 40 / 60 split to the wei, a buy within its floor, and 75% of it burned in the same transaction with the supply down by
exactly that. Gas is tiny; the real run spends about 0.11 test HYPE, almost all of it the pool's seed.

Three days after the real run, the main wallet calls `executeChange(listing.call)` on the test vault's guard (the call
is in the deployment record).

Found by the rehearsal and fixed: `CloakGovernor`'s code was 1,001 bytes over the 24,576-byte limit, so it couldn't
have been deployed on any network. `contracts-gloam/foundry.toml` now compiles it alone with via-IR (21,399 bytes);
its 31 tests and 4 invariants (25,600 calls each) pass on that build.

## 3. Before

- `DEPLOYER_PK` in the session's environment (never printed, never committed). Deleted again when the deploy is done.
- The main wallet holds enough testnet HYPE (faucet: elysium.kinetiq.xyz). It held 0.28 on Dec 2: enough to deploy
  (about 0.11), not for a week of buyback rounds and governance votes. Top it up first.
- A rehearsal of the whole deploy on a fork of testnet (`--rehearse`), with every read-back check passing.

## 4. Battle-test checklist (all of it before `main`, D-08)

Each line is run on the deployed testnet contracts, with the transaction recorded in section 5. "Wrong role" means a
fresh wallet that holds nothing special.

### CloakBurner
- [x] Send tCLOAK to it, anyone calls `burn()`: supply falls by exactly that, `burnedFromSupply` matches.
- [x] `burn()` with nothing in it reverts.

### CloakBuyback
- [x] Send HYPE, `split()`: 40% at the treasury, 60% in `budget`, to the wei.
- [x] Send tCLOAK, `split()`: all burned.
- [ ] Send test USDC, `sweep()`: 40% at the treasury; the keeper sells the 60%; the HYPE lands in `budget`.
- [ ] Wrong role calls `sellToken`: refused. Keeper sells through a pool with a hook it isn't allowed: refused.
      Keeper sells with a floor above the market: refused.
- [x] Wrong role calls `setKeeper`: refused. The treasury changes the keeper and back.
- [ ] `observe()` every 5 minutes for a day: one sample per gap, no more.
- [x] Keeper buys: 75% burned in the same transaction, 25% at the treasury, the piece within every limit.
- [x] Wrong role calls `buy()` within 2 days of the last buy: refused (done). After 2 days of no buy: accepted (Dec 9, a fresh wallet bought 493.57 tCLOAK, 75% burned, tx `0xbccf…f4d5`). Any buy shuts the door again for 2 days.
- [ ] A second buy within an hour: refused (done). The day's limit reached: refused until the next day.
- [x] Push the pool's price more than 1% and call `buy()`: refused. Bring it back: accepted (Dec 9: pushed 2.98% with `TestPriceMover`, `PriceOff`; brought back, then bought).
- [x] One pushed sample among honest ones: the median doesn't move (Dec 9: 3 honest, 1 pushed 2.98%, median moved 0%).
- [ ] A week of daily buys by the keeper at random times, with the books (`hypeIn`, `budget`, totals) matching the
      balances every day.

### CloakGovernor
- [x] Propose from a private balance (the relay sends it; no wallet shown). Part B, Dec 11.
- [x] Decision deposit from private balances, seeded by two people (D-23): the first share leaves it waiting, the
      second fills it, only what was left counts, and the proposal starts deciding. Part B, Dec 11.
- [x] A fourth proposal queues while three are deciding (maxDeciding 3), and starts in the slot a cancelled one frees.
      Part C, Dec 11.
- [x] Votes at every conviction, Aye, Nay and Abstain; a revote and a removal signed by the owner key. Live Dec 11:
      conviction 0 and 1, Aye, Nay and Abstain, a revote and a removal, tallies exact (part B). Convictions 2 to 6
      counted at 2x to 6x, each winning vote locked exactly 2, 4, 8, 16 and 32 lock periods after the end, release
      refused by the SDK and by the governor before then (part C). The last lock (Dec 12, 13:25 UTC) released on
      Dec 12, every person's private tCLOAK checked to the wei, the governor holding nothing of theirs (`PHASE=2`).
- [x] Revote, remove, release and exit with a wrong signature, an old nonce, or another chain's signature: refused.
      Revote in part B; removeVote, release and exit in part C, the right signature going through after. One real
      exit in the clear to a fresh address. Dec 11.
- [x] Every proposal burns its submission deposit through `CloakBurner` when it opens (D-12). A proposal passes
      (confirm period held, decision deposit back), one is rejected (decision deposit burned), one expires, one is
      cancelled (decision deposit and votes back), one is killed (decision deposit burned). Expired and passed in
      part B; in part C one approved, one rejected (its two seeds' counted parts, 500,000 together, burned by
      `burnForfeited`), one cancelled (two seeds and a vote back whole), one killed (500,000 burned, the 485 above it
      back; a second `burnForfeited` refused). Dec 11.
- [x] Winning votes stay locked for their conviction's periods; losing and no-conviction votes are free at the end;
      `release` before then is refused. Part B, Dec 11.
- [x] `release` back into the vault as new notes: all 9 positions, and every person's private tCLOAK equals start
      less the vault's 0.5% per action and their burned deposits, to the wei. Part B, Dec 11.
- [x] Wrong role calls `cancel`, `kill`, `queueParams`, `lowerMaxLocked`, `offerGuardian`: refused.
- [ ] `queueParams`, then `applyParams` before 3 days: refused; after: applied (Dec 9, tx `0xb754…064b`), and only new proposals use it (checked in part B).
- [x] Lower the cap; an action above it is refused; nothing held moves. Part C, Dec 11: the guardian lowered it to
      8,811,334 (1M above what was held); the total held, the governor's balance and every position stayed the same;
      a 2,500,000 action answered `OverCap`; raising the cap at once refused. The old 50,000,000 is queued back with
      `queueParams` and applies after 3 days (Dec 14, 05:27 UTC); until then actions up to about 1.8M fit.
- [x] Guardian handover to a second wallet and back.

### The app (testnet.oncloak.xyz/app/govern)
- [x] The governor's address and block are in the SDK's testnet entry (`token.governor`, `token.governorBlock`), and the
      keeper's relay allowlist takes the governor (Bob set `GLOAM_ESCROWS` on Render, Dec 11).
- [ ] Propose, place a decision deposit, vote at each lock, take a vote back, and bring free $CLOAK back, all from the
      page, with no wallet shown on any transaction. By hand (Bob): Vercel's bot checkpoint keeps automated browsers
      off the live site. Keep each action under about 1.8M tCLOAK until the cap's queued raise applies (Dec 14).
- [ ] "Your locks" survives a reload, and a second device with the same wallet can bring the $CLOAK back.

### Everything together
- [ ] Revenue in, split, a token swept and sold, a buy, a burn, a governance deposit burned: the burner's total equals
      the sum of what was sent to it.
- [ ] The token page's numbers match the chain.
- [ ] A stress run: many votes and buys in a short time, with the books matching after.
- [ ] the access review (kept privately) redone against the deployed code, with nothing open.
- [ ] Bob signs off. Then, and only then, `cloak-token` goes to `main`, and mainnet follows its own checklist.

## 5. Addresses

Record: `deployments/elysium-testnet-token.json`. Explorer: elysium.kinetiq.xyz/testnet-explorer.

| Contract | Address |
|---|---|
| TestCloak (tCLOAK) | `0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d` |
| HYPE / tCLOAK pool | PoolManager `0x51027076df8416e42ea8438b27a0c433d9662e68`, fee 0.3%, tick spacing 60, no hook |
| TestPoolSeeder | `0xbf789c0ad77c0aa4d537f48a15c87885d64753c8` |
| CloakBurner | `0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f` |
| CloakBuyback | `0x3af8fd3dd678671990e80bbfc57d9eacdbfa522f` |
| CloakGovernor | `0xde689841e8f3b17e4a3d08ae8f944a6b1f5ce663` (from block 35675627, Dec 11; D-12 deposit rules and seeded decision deposits, D-23. Testnet timings: 1 h to seed, 1 h voting, 10 min confirming, 1 h lock periods. Before it: `0x31ffd5cce54aaa6d4c2d2c17cd2214d9e3851478`, one depositor, parts A and B run on it; `0x9eebb8381addacd4c4b6e44c48e812761d30905b`, old rules, unused) |
| Treasury, keeper, guardian | `0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6` (the testnet main wallet, for now) |
| tCLOAK listing | **executed Dec 6, 2026** on guard `0x8660964d071B9FD6f8aB3E63b368bd8aab911cCD` by the main wallet (`0x3318e2f6d8e252163b52e8655cdb2f54f3ae6b768c1cfd16b873de0e36be1b45`, block 34461888): `depositLimit(tCLOAK)` = 2,500,000 per deposit, 200,000,000 in all |

## 6. Battle-test log

Round 1, Dec 3 (`e2e-gloam/battle-token.mjs`, full hashes in `e2e-gloam/battle-token.last.json`): the burner and the
buyback, 16 of 16 passed. "Simulated from a stranger" means the call was run from an address with no role and the
contract refused it with the expected error, without spending gas.

| Date | Check | Transaction | Result |
|---|---|---|---|
| Dec 3, 2026 | burner: 1,000 tCLOAK burned, the supply down by exactly that | `0xc45eaa5cc6…` | passed |
| Dec 3, 2026 | burner: burn() with nothing in it is refused | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: 0.02 HYPE split 40 / 60 to the wei | `0xd617b1405c…` | passed |
| Dec 3, 2026 | buyback: split() with nothing new is refused | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: 5,000 tCLOAK revenue all burned | `0x9cd9b72a9b…` | passed |
| Dec 3, 2026 | buyback: sweep() refuses $CLOAK | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: a stranger can't sell tokens | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: a stranger can't name the keeper | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: a stranger can't buy within 2 days of the deploy | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: a stranger can't run the swap callback | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: the treasury changes the keeper and back | `0x3175b2ab0d…` | passed |
| Dec 3, 2026 | buyback: 4 price samples, 5 minutes apart | `0x0760a7561b…` | passed |
| Dec 3, 2026 | buyback: a second sample within the gap isn't recorded | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: the keeper buys 496.027303890107812554 tCLOAK for 0.0005 HYPE, at least 492.5 | `0xfbbf4e8745…` | passed |
| Dec 3, 2026 | buyback: 75% burned in the same transaction, 25% to the treasury | simulated from a stranger | passed |
| Dec 3, 2026 | buyback: a second buy within the hour is refused | simulated from a stranger | passed |

Dec 6: tCLOAK listed in Cloak's test vault. The listing queued at deploy (Dec 3) passed the vault's 3-day timelock,
and the testnet main wallet (the guard's controller) executed it. `depositLimit(tCLOAK)` reads 2,500,000 per deposit
and 200,000,000 in total. Private tCLOAK can now be shielded, so the governor's checks and the app's can start.

| Date | Check | Transaction | Result |
|---|---|---|---|
| Dec 6, 2026 | tCLOAK listing executed on guard `0x8660964d…1cCD` (block 34461888) | `0x3318e2f6d8e252163b52e8655cdb2f54f3ae6b768c1cfd16b873de0e36be1b45` | passed |
| Dec 6, 2026 | `depositLimit(tCLOAK)` is 2,500,000 / 200,000,000 | read | passed |

Round 2, Dec 6, governor part A (`e2e-gloam/battle-govern.mjs`, full hashes in `e2e-gloam/battle-govern.last.json`):
the guardian's powers and the 3-day rule, 11 of 11 passed. The rules queued are today's own numbers, so applying them
changes nothing. `--apply` runs after Dec 9, 12:13 UTC. Part B (proposals, deposits, votes, release, exit) needs
private tCLOAK and real proofs. Lowering the cap comes last, so it doesn't limit part B.

| Date | Check | Transaction | Result |
|---|---|---|---|
| Dec 6, 2026 | governor: a stranger can't call `cancel`, `kill`, `queueParams`, `lowerMaxLocked`, `offerGuardian` or `acceptGuardian` (6 checks) | simulated from a stranger | passed |
| Dec 6, 2026 | governor: the guardian queues rules (the same numbers) | `0x3395853dde…` | passed |
| Dec 6, 2026 | governor: applying them before 3 days is refused | simulated from a stranger | passed |
| Dec 6, 2026 | governor: the role goes to a fresh wallet, the old guardian loses every power | `0x19215f9c53…` | passed |
| Dec 6, 2026 | governor: and back to the main wallet | `0x4586e42535…` | passed |

Dec 6: router V5 with the concentrated-liquidity route deployed on testnet (`e2e-gloam/deploy-router-v5-cl.mjs` (retired, `e2e-gloam/RETIRED.md`),
rehearsed on a testnet fork first, `deployments/elysium-testnet-router-v5-cl.json`). New library, settings and router
over the same vaults and trade fee. No CL factory on testnet: Ramses has none, so its pools stay tested on the
mainnet fork. The SDK's testnet record, /security and the testnet keeper's relay allowlist point at it. The old
router stays in the allowlist so swaps already started on it can finish.

| Date | Check | Transaction | Result |
|---|---|---|---|
| Dec 6, 2026 | CloakRoutePools `0x3d204433…705a`, CloakRouterSettings `0xaaf2a382…cb96`, CloakRouterV5 `0x2b6603eb…2ed1` (block 34486332), every setting read back | deploy | passed |
| Dec 9, 2026 | governor: the rules queued Dec 6 apply after 3 days, the same numbers | `0xb7546bce54d0400fa7e8d1007fe39174a01fa4cb150f9bec9a33241283ce064b` | passed |
| Dec 11, 2026 | governor `0xde689841…e663` with seeding (D-23), part B phase 1 on live testnet (`e2e-gloam/battle-govern-b.mjs`): proposals from private balances, D-12 burns, A's title and text on chain, a deposit seeded by two people, 5 weighted votes, revote and removal, three bad revote signatures refused, B expired, A passed, locks held, early release refused, 6 free positions released | `e2e-gloam/battle-govern-b.last.json` | 17 of 17 passed |
| Dec 11, 2026 | the same, phase 2: the locked votes released after their hour, every person's private tCLOAK exact to the wei | `e2e-gloam/battle-govern-b2.last.json` | 2 of 2 passed (the first try's books check hit a passing RPC error after the releases, and the rerun passed) |
| Dec 11, 2026 | part C phase 1 on live testnet (`e2e-gloam/battle-govern-c.mjs`, 7 people): a fourth proposal queued while three decided and started when one was cancelled; Aye votes at convictions 2 to 6 counted 2x to 6x; bad signatures on removeVote, release and exit refused; a real exit in the clear; cancel (all back whole), kill and reject (counted seed parts burned by `burnForfeited`, 500,000 each); approved after its confirm period; locks of 2 to 32 periods exact, early release refused by the SDK and the governor; the cap lowered, nothing held moved, a larger action answered `OverCap`, the old cap queued back; 12 free positions released | `e2e-gloam/battle-govern-c.last.json` | 34 of 34 governor checks passed (the first run's script crashed printing an error, fixed and resumed; the relay hides custom errors, so `OverCap` was read with an eth_call) |
| Dec 11 to 12, 2026 | part C phase 2: each locked vote released as its lock ends (2, 4, 8, 16 and 32 hours), then every person's private tCLOAK to the wei | `e2e-gloam/battle-govern-c2.last.json` | passed: every lock released on time, the last (32 h) on Dec 12; each of the 7 people's private tCLOAK equals start minus the vault fee, burned deposits and exits, to the wei; the governor holds nothing of theirs |
| Dec 12, 2026 | D-27 on testnet: the launch config's (`0x6cb4…8098`) fees to `CloakBuyback` queued from the main wallet (tx `0x2b95b3c3…4eea`), runs from Dec 15 04:55 UTC (`e2e-gloam/testnet-fee-route.mjs`), applied Dec 18 (tx `0xa63e3ceb…3af2`) | `feeRecipient()` reads `CloakBuyback` (`0x6c5d…4b57`) | done |

Dec 6, stress on a fork of live testnet (`e2e-gloam/stressB-*.mjs`; deployed contracts, real proofs, the keeper's
relay run locally, nothing sent to the live chain): payment links v2 under load 12 of 12 (10 senders, 30 shares,
claimers racing the sender, every share paid once, books exact to the wei); trades through router V5 `0x2b6603eb`
7 of 7 (fee to the buyback to the wei); governor part B 22 of 22 (every D-12 burn, votes at each conviction, bad
signatures refused, locks, releases back as notes, books exact). Two fixes came out of it: a claimer who lost a race
for a link share was told they'd claimed it (`landedAnyway` now checks this call's own change note or recipient), and a
trade refused for a moved price now says so instead of "Something went wrong".
