# $CLOAK on Elysium testnet: runbook and battle-test checklist

Status: **not deployed yet.** Waits for `DEPLOYER_PK` (the testnet main wallet) in the session's environment.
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
- [ ] Send tCLOAK to it, anyone calls `burn()`: supply falls by exactly that, `burnedFromSupply` matches.
- [ ] `burn()` with nothing in it reverts.

### CloakBuyback
- [ ] Send HYPE, `split()`: 40% at the treasury, 60% in `budget`, to the wei.
- [ ] Send tCLOAK, `split()`: all burned.
- [ ] Send test USDC, `sweep()`: 40% at the treasury; the keeper sells the 60%; the HYPE lands in `budget`.
- [ ] Wrong role calls `sellToken`: refused. Keeper sells through a pool with a hook it isn't allowed: refused.
      Keeper sells with a floor above the market: refused.
- [ ] Wrong role calls `setKeeper`: refused. The treasury changes the keeper and back.
- [ ] `observe()` every 5 minutes for a day: one sample per gap, no more.
- [ ] Keeper buys: 75% burned in the same transaction, 25% at the treasury, the piece within every limit.
- [ ] Wrong role calls `buy()` within 2 days of the last buy: refused. After 2 days of no buy: accepted.
- [ ] A second buy within an hour: refused. The day's limit reached: refused until the next day.
- [ ] Push the pool's price more than 1% and call `buy()`: refused. Bring it back: accepted.
- [ ] One pushed sample among honest ones: the median doesn't move.
- [ ] A week of daily buys by the keeper at random times, with the books (`hypeIn`, `budget`, totals) matching the
      balances every day.

### CloakGovernor
- [ ] Propose from a private balance (the relay sends it; no wallet shown).
- [ ] Decision deposit from a private balance; the proposal starts deciding. A fourth one queues.
- [ ] Votes at every conviction, Aye, Nay and Abstain; a revote and a removal signed by the owner key.
- [ ] Revote, remove, release and exit with a wrong signature, an old nonce, or another chain's signature: refused.
- [ ] A proposal passes (confirm period held), one is rejected (submission deposit burned through `CloakBurner`), one
      expires, one is cancelled (everything back), one is killed (deposits burned).
- [ ] Winning votes stay locked for their conviction's periods; losing and no-conviction votes are free at the end;
      `release` before then is refused.
- [ ] `release` back into the vault as new notes, and the owner spends them.
- [ ] Wrong role calls `cancel`, `kill`, `queueParams`, `lowerMaxLocked`, `offerGuardian`: refused.
- [ ] `queueParams`, then `applyParams` before 3 days: refused; after: applied, and only new proposals use it.
- [ ] Lower the cap; an action above it is refused; nothing held moves.
- [ ] Guardian handover to a second wallet and back.

### The app (testnet.oncloak.xyz/app/govern)
- [ ] The governor's address and block are in the SDK's testnet entry (`token.governor`, `token.governorBlock`), and the
      keeper's relay allowlist takes the governor.
- [ ] Propose, place a decision deposit, vote at each lock, take a vote back, and bring free $CLOAK back, all from the
      page, with no wallet shown on any transaction.
- [ ] "Your locks" survives a reload, and a second device with the same wallet can bring the $CLOAK back.

### Everything together
- [ ] Revenue in, split, a token swept and sold, a buy, a burn, a governance deposit burned: the burner's total equals
      the sum of what was sent to it.
- [ ] The token page's numbers match the chain.
- [ ] A stress run: many votes and buys in a short time, with the books matching after.
- [ ] `docs/token/ACCESS-REVIEW.md` redone against the deployed code, with nothing open.
- [ ] Bob signs off. Then, and only then, `cloak-token` goes to `main`, and mainnet follows its own checklist.

## 5. Addresses

Filled in by the deploy.

## 6. Battle-test log

| Date | Check | Transaction | Result |
|---|---|---|---|
