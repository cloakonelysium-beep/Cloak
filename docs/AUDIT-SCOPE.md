# Cloak v2: audit scope

> **Unfrozen, Dec 9, 2026 (Bob).** There is no auditor yet, and Cloak is moving to a post-quantum baseline (new
> vaults, renamed contracts, a full redeploy, tested on testnet first). The commit below is no longer frozen. This
> scope gets rewritten for the baseline, and the audit freezes that commit instead. Kept below as the record of what
> is on mainnet today.

**Repository:** https://github.com/cloakonelysium-beep/Cloak
**Commit:** `3d5d4e2f2966a4d9f9030cd9eb474d4a250e7917` (`main`, Nov 13, 2026). This is the code deployed on Elysium
mainnet (the explorer's verified source matches it), and the code in scope is frozen at this commit until the audit is
done. Every later commit on `main` up to Nov 29 leaves `contracts/src` and `contracts-v4/src` unchanged.

**Changed since the scope of Nov 12** (`e55dde9`, which is no longer on any branch): the fixes from the GLOAK audit of
Nov 13. `CloakAuction` sends a failed launch's tokens to the dead address when the token came through the factory's
one-time door (GLOAK); `CloakVesting`'s one-time door checks the factory and maker it's given; `CloakV4Market` honours
a token's own swap gate and measures what a buy actually delivers. About 40 lines in all.

This replaces the scope we shared on Nov 6, which was for Cloak v1 (github.com/NECOKIZZ/Cloak). Cloak v2 is a new
repository: launches now settle into Uniswap v4 pools, and private balances run on Gloam's shielded vault instead of our
own vaults and circuits.

## What Cloak does

Cloak launches tokens on Elysium (an Arbitrum Orbit chain with a single sequencer) through a sealed-bid,
uniform-price auction:

1. **Commit.** Bidders lock a HYPE deposit with a hash of their bid and a drand-timelocked ciphertext of it.
2. **Reveal.** Once the drand round passes, the keeper (or anyone) opens each bid with its preimage. A bid that's never
   revealed loses a penalty from its deposit.
3. **Settle.** The auction walks price ticks from high to low to find one clearing price, then opens a Uniswap v4 pool
   at that price through Cloak's hook.
4. **Claim.** Every winner pays the same price, and the rest of each deposit comes back.

NFT drops use the same sealed bids: a new collection sold through `CloakDrop`, or NFTs that already exist sold through `CloakEscrowDrop`.

The full rules are in [`docs/RULES.md`](RULES.md), and the design and its decisions in [`docs/WHITEPAPER.md`](WHITEPAPER.md).

## In scope

Counted without blank lines or comments:

| File | Lines | What it does |
|---|---|---|
| `contracts/src/CloakConfig.sol` | 334 | Launch rules (launch fee, bid and deposit caps). Loosening a rule waits a 3-day timelock once setup ends. |
| `contracts/src/CloakFactory.sol` | 105 | Creates a launch: the token, its auction and its vesting. |
| `contracts/src/CloakAuction.sol` | 460 | Commit, reveal, settle and claim, the no-reveal penalty, and pull-based payouts. |
| `contracts/src/CloakToken.sol` | 49 | The launched ERC-20. |
| `contracts/src/CloakVesting.sol` | 98 | Linear vesting for a creator's allocation, and the deployer that makes launch tokens and vesting contracts for the factory. |
| `contracts/src/CloakDrop.sol` | 555 | `CloakDrop` and `CloakDropFactory`: one NFT collection and its sealed sale (guaranteed spots, sealed bids with a whitelist boost, one clearing price, a fair draw for ties). |
| `contracts/src/CloakEscrowDrop.sol` | 535 | `CloakEscrowDrop` and `CloakEscrowDropFactory`: a sealed auction of NFTs that already exist, held in escrow from creation. |
| `contracts/src/CloakSpotBook.sol` | 87 | Whitelist spot sales on drops: winners name the wallets to whitelist. |
| `contracts-v4/src/CloakV4Hook.sol` | 351 | The factory's seeder and Uniswap v4 hook: at settlement it opens a HYPE / token pool at the clearing price as one permanent full-range position, then runs the anti-snipe fee and splits trading fees (20% to Cloak, the rest to the creator). |
| `contracts-v4/src/CloakV4Market.sol` | 143 | A launch's v4 pool as Cloak's contracts and SDK see a market: native HYPE in and out, reserves and a time-weighted price. |
| **Total** | **about 2,720** | |

**Compiler settings:**
- `contracts/`: solc 0.8.24, `shanghai`, optimizer at 200 runs, `via_ir`.
- `contracts-v4/`: solc 0.8.26, `cancun`, the same settings as Uniswap's v4-core.

**Deployment, for context:** `e2e-gloam/deploy-v2-factory.mjs` (with `e2e-gloam/v2factory.mjs`) deploys the config, the hook at its flagged address and the factory, and hands the config's ownership over. `e2e-gloam/deploy-drops.mjs` deploys the two drop factories and `CloakSpotBook` on the same config; none of them has an owner or admin.
Please flag anything you see in how roles are assigned.

## Out of scope

- **Everything built on Gloam's shielded vault:** `contracts-gloam/` (the launch vault, escrows, batchers, routers and
  receipt checks) and Gloam's own vault, circuits and keys (`vendor/gloam`). These go through Gloam's own audit
  process.
- **Code that doesn't ship to mainnet:** the Uniswap V2 path (`CloakPair`, `CloakSeeder`, `CloakV2Market`,
  `CloakFeeLocker`), `contracts-v4/src/experiment` and `TestToken`. `CloakAuction` imports `CloakPair.sol` only for its token interface and the V2 fallback.
- Uniswap v4-core and v4-periphery, solmate and forge-std, used as they are.
- The TypeScript SDK, keeper, relay and site.

## Running the tests

```bash
git clone https://github.com/cloakonelysium-beep/Cloak && cd Cloak
git checkout 3d5d4e2f2966a4d9f9030cd9eb474d4a250e7917
cd contracts && forge test
cd ../contracts-v4 && forge test
```

`contracts-v4` reads Cloak's launch contracts from `../contracts/src`. Its `CloakV4Mainnet` tests run against a fork
of Elysium mainnet and are skipped unless `MAINNET_RPC` is set.

## Earlier reviews

All findings so far and what we did about each are in [`SECURITY.md`](../SECURITY.md): the review log, and every
finding in detail under "Findings in detail". Known issues we've accepted for the beta are listed there too, such as
W-01, where one well-funded bidder can fill a launch's deposit cap while the beta caps are on.

## Contact

Bob, on the Telegram thread or by DM to [@cloakonelysium](https://x.com/cloakonelysium) on X.
