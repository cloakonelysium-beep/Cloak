# Cloak: audit scope for the post-quantum baseline

**Repository:** https://github.com/cloakonelysium-beep/Cloak, branch `main`
**Commit:** `d429222038f0877ce35d5e641175359e3903d69e`, the commit Elysium mainnet was deployed from on Dec 12, 2026
(blocks 23,463,847 to 23,464,628). Every file in scope is byte for byte the same at the tip of `main` (the
contract folders and `vendor/gloam` have no change since): later commits touch only the site, the keeper, the SDK and
the docs, which are out of scope.

Written Dec 12, 2026 from what `e2e-gloam/deploy-baseline-mainnet.mjs` deploys (with `e2e-gloam/v2factory.mjs`), plus
every file those contracts import and the contracts their factories create. It replaces the Nov 13 scope, which covered
only the launch and drop contracts on today's mainnet.

## What Cloak does

Cloak runs on Elysium (an Arbitrum Orbit chain with a single sequencer), on top of Gloam's shielded vault:

- **Sealed-bid launches.** Bidders lock a HYPE deposit with a hash of their bid and a drand-timelocked ciphertext. The
  keeper (or anyone) opens the bids after bidding closes, one clearing price is found, and the pool opens at that price
  (Uniswap v4 through Cloak's hook, or Ramses V3). An unopened bid loses at least 20%.
- **Premium bids.** A $CLOAK holder proves privately that they hold at least the threshold and their bid ranks higher.
- **Private balances.** Notes in Gloam's post-quantum vault and in Cloak's two vaults (launch tokens, outside tokens).
  Swaps, batch rounds, bids, receive addresses and governance all spend notes with Gloam's proofs, sent by a relayer.
- **NFT drops.** The same sealed bids, for a new collection or NFTs that already exist.
- **OTC.** Sealed-bid sales of token blocks, private deal links and wanted posts, for listed tokens and Cloak launches.
- **$CLOAK.** A capped buyback that burns, and a governor for private conviction voting.

The full rules: [`docs/RULES.md`](RULES.md). The design: [`docs/WHITEPAPER.md`](WHITEPAPER.md). The move to
post-quantum vaults: [`docs/POSTQUANTUM-MIGRATION.md`](POSTQUANTUM-MIGRATION.md).

## In scope

Counted without blank lines or comments. **45 files, about 10,123 lines.**

### Launches

| File | Lines | What it does |
|---|---|---|
| `contracts/src/CloakConfig.sol` | 334 | Launch rules (fee, bid and deposit caps, floors). Loosening waits a 3-day timelock, tightening is instant. |
| `contracts/src/CloakFactory.sol` | 105 | Today's launch factory (already on mainnet), still listed by the new launch vault. |
| `contracts/src/CloakPremiumFactory.sol` | 134 | Creates premium launches (Uniswap v4 or Ramses market), each with its token, auction and vesting. |
| `contracts/src/CloakAuction.sol` | 460 | Commit, reveal, settle and claim, the no-reveal penalty, pull-based payouts. |
| `contracts/src/CloakAuctionPremium.sol` | 525 | The auction with $CLOAK holders' private premium bids (a funds proof boosts a bid). |
| `contracts/src/CloakPremiumConfig.sol` | 86 | Premium bid settings (boost, threshold, proof checker). Loosening waits 3 days. |
| `contracts/src/CloakToken.sol` | 49 | The launched ERC-20. |
| `contracts/src/CloakVesting.sol` | 98 | A creator's linear vesting, and the deployer that makes tokens and vesting contracts for a factory. |
| `contracts/src/CodeStore.sol` | 45 | Stores creation code in a contract so the factories fit the size limit. |
| `contracts/src/CloakRamsesSeeder.sol` | 317 | Opens a Ramses launch's concentrated-liquidity pool at the clearing price and holds the position. |
| `contracts/src/CloakPair.sol` | 133 | Compiled in: the auction imports it for its token interface and the V2 fallback. Not deployed on its own. |
| `contracts/src/CloakV2Market.sol` | 128 | Compiled in: `CloakRamsesSeeder` uses its `mulDiv`. Not deployed on its own. |
| `contracts/src/uniswap/IUniswapV2.sol` | 27 | Interfaces only. |
| **Launches** | **2,441** | |

### Uniswap v4

| File | Lines | What it does |
|---|---|---|
| `contracts-v4/src/CloakV4Hook.sol` | 351 | Seeder and Uniswap v4 hook: opens the pool at the clearing price, anti-snipe fee, fee split. |
| `contracts-v4/src/CloakV4Market.sol` | 143 | A launch's v4 pool as a market: native HYPE in and out, reserves, a time-weighted price. |
| **Uniswap v4** | **494** | |

### NFT drops

| File | Lines | What it does |
|---|---|---|
| `contracts/src/CloakDrop.sol` | 555 | Sealed NFT drop (base contract of the premium drop). |
| `contracts/src/CloakDropPremium.sol` | 618 | Sealed NFT drop with premium bids, and its factory. |
| `contracts/src/CloakEscrowDrop.sol` | 535 | Sealed auction of NFTs that already exist (base contract of the premium one). |
| `contracts/src/CloakEscrowDropPremium.sol` | 588 | The same with premium bids, and its factory. |
| **NFT drops** | **2,296** | |

### Vaults, trading and private proofs (on Gloam's vault)

| File | Lines | What it does |
|---|---|---|
| `contracts-gloam/src/CloakLaunchVault.sol` | 156 | Gloam's vault code (`ShieldPoolCore`) plus launch-token admission from listed factories. |
| `contracts-gloam/src/CloakEcosystemVault.sol` | 92 | Gloam's vault code plus fixed listing checks for outside tokens. |
| `contracts-gloam/src/CloakDelayed.sol` | 72 | The 3-day delayed settings both vaults and the router settings use. |
| `contracts-gloam/src/CloakRouter.sol` | 125 | Private buys and sells across the vaults, with the trade fees. |
| `contracts-gloam/src/CloakRoutePools.sol` | 209 | Route-finding library linked into the router (v4 hooks, Ramses V3). |
| `contracts-gloam/src/CloakRouterSettings.sol` | 168 | Approved hooks and pools for the router, timelocked. |
| `contracts-gloam/src/CloakSwapBase.sol` | 252 | Shared swap escrow logic. |
| `contracts-gloam/src/CloakSwapV4.sol` | 177 | Uniswap v4 swaps for the escrows. |
| `contracts-gloam/src/CloakQuoter.sol` | 44 | Read-only quotes. |
| `contracts-gloam/src/CloakTradeFee.sol` | 82 | A trade fee's rate and where it goes, timelocked. Deployed twice: sales out of Cloak's vaults, swaps out of Gloam's. |
| `contracts-gloam/src/CloakBatcherBase.sol` | 411 | Batch rounds: standard sizes, a time-weighted price window, net trade only. |
| `contracts-gloam/src/CloakBatcher.sol` | 89 | The batcher on the launch vault. |
| `contracts-gloam/src/CloakBids.sol` | 230 | Private bids: a note pays into a one-time bid account, finished or exited with the owner key. |
| `contracts-gloam/src/CloakReceive.sol` | 133 | Receive addresses: a normal address that sweeps into a private balance. |
| `contracts-gloam/src/CloakFundsGate.sol` | 155 | Private proof of holding funds (premium bids, governance). |
| `contracts-gloam/src/CloakReceiptCheck.sol` | 44 | Private payment receipts. |
| `contracts-gloam/src/GloamFundsVerifierFinal.sol` | 122 | Groth16 verifier for the funds proof (generated, on Gloam's final keys). |
| `contracts-gloam/src/GloamReceiptVerifierFinal.sol` | 118 | Groth16 verifier for the receipt proof (generated). |
| **Vaults, trading and private proofs (on Gloam's vault)** | **2,679** | |

### OTC

| File | Lines | What it does |
|---|---|---|
| `contracts/src/CloakOtcTokenList.sol` | 102 | Which tokens OTC may sell (listed with a delay by the owner wallet), and the shared fee settings (timelocked raise, instant cut). |
| `contracts/src/CloakOtcTokenSale.sol` | 678 | Sealed-bid sales of token blocks in lots, with premium bids, and their factory. |
| `contracts/src/CloakDealLink.sol` | 133 | A private deal at a set price, by link, with a sealed offer the buyer opens. |
| `contracts/src/CloakWantedPost.sol` | 136 | A buyer's public "wanted" post that sellers fill with sealed offers. |
| **OTC** | **1,049** | |

### $CLOAK

| File | Lines | What it does |
|---|---|---|
| `contracts-gloam/src/CloakBuyback.sol` | 385 | Takes Cloak's revenue: 40% to the treasury, 60% buys $CLOAK, 75% of that burned. Capped. |
| `contracts-gloam/src/CloakGovernor.sol` | 674 | Private conviction voting with $CLOAK held privately; HYPE rewards passed to lockers. |
| `contracts-gloam/src/CloakBurner.sol` | 57 | Burns $CLOAK. Already on mainnet; the buyback sends to it. |
| `contracts-gloam/src/CloakWHYPE.sol` | 48 | The routers' fixed WHYPE (a WETH9 port). Already on mainnet. |
| **$CLOAK** | **1,164** | |

The generated verifiers (about 240 lines) are standard snarkjs output; the auditor may treat them as a check that the
right keys are embedded rather than line by line.

## Deployed on Elysium mainnet (chain 99901)

Deployed Dec 12, 2026 from the commit above, by `0xBCB87773362387812532a1403d8F75D4E13F259d`. Every contract is
source-verified on the Elysium explorer. The full record, with blocks and settings: `deployments/elysium-mainnet.json`.

| Contract | Address |
|---|---|
| CloakLaunchVault | `0xea756fb05bb259c04c9ee596285221f71ac306c2` |
| CloakLaunchVault guard (VaultOwnerGuard) | `0x1f22d16d653ed8324f7c276e24fdb81cf39b06db` |
| CloakEcosystemVault | `0xab7669eced2876bbbdff906891f73643279e4ada` |
| CloakEcosystemVault guard (VaultOwnerGuard) | `0x6cc75be38b99053aa60562fe64bfd1f8bf715b0e` |
| CloakVaultMove (old launch vault) | `0xb7e295d0337cd7c1c82c6ca6972f1c576d37a49d` |
| CloakVaultMove (old ecosystem vault) | `0x3052c60b298bbe12bccd3814747f6a0b0a4d50c6` |
| CloakFactory (premium) | `0xf2cdd24f52ec9332b2444dd88729a9514cb9c398` |
| CloakConfig (premium) | `0x0334c4fc6749ca90c5cdd85d2f83338d83431376` |
| CloakV4Hook (premium) | `0xEF1a6351886FC97635442AFa271f574c51F72a80` |
| CloakFactory (Ramses) | `0xe91ab0ca58a4eb88520324f36d6be61f9a9d3773` |
| CloakConfig (Ramses) | `0x5bd7f0e30bb8a57533a38533bd362d8c74465453` |
| CloakRamsesSeeder | `0xbe1d846afc3302fb19eff7445ff8bb45b4260690` |
| CloakVestingDeployer (premium) | `0xb1c6a28e3c8da11ed25c31f4401d7423ffb1650c` |
| CloakVestingDeployer (Ramses) | `0xc72b6cf94d27e034769a9f311b0dfd117e916fc2` |
| CloakPremiumConfig | `0x2d125ee28fff53ceed96c8ed3a3d6dd876aad69b` |
| CloakFundsGate | `0xf4c5064805df42d2df731acd7a948a3873779e36` |
| CloakReceiptCheck | `0xeff658f86f796ed5dfad8c3ecbc8210627a80fe5` |
| CloakDropFactory (premium) | `0x2a8e7c5e0b7a580948c52f6418a788a8edeb6a8a` |
| CloakEscrowDropFactory (premium) | `0x8babb8bafdbfa589ba419bc85d034971f5545601` |
| CloakRouter | `0x6d7cae8b84992ac88c60f4e4c416ffdfd4ceb7d7` |
| CloakRoutePools (library) | `0xcaac86c744c54ed779cfa311e4f399c6f5f8964e` |
| CloakRouterSettings | `0x6395e345ba9ee2a8eeeab3dbc0fb12ef4a8e4ec2` |
| CloakQuoter | `0x287d4b6374b6550f120843167ea7cfefe3eeeafb` |
| CloakTradeFee | `0x3e78f474124119e8963ef74bf0071d2b41667429` |
| CloakBatcher | `0x6f648cb063401484df2ada3025358e22a81b1afa` |
| CloakReceive | `0xeba22344f608c6b645517ef867922d09dd25f0e2` |
| CloakBids | `0x9c72868153a1c1eac8c88f042887cf06325a8596` |
| CloakBuyback | `0xc860facc4c66b4069d7dc899fb46afd3554f5dcb` |
| CloakGovernor | `0xe1b964433bdbee455df0edec8f129f04b9587016` |
| CloakOtcTokenList | `0xfc23caeb03c30ea47f655f8a678a9e5a40f82b77` |
| CloakOtcTokenSaleFactory | `0x29f5298695ad46861ea0b032e8368b1440b970c9` |
| CloakDealLink | `0xd9c2068fd6d50b78cce938ff7ef757094fb62bbe` |
| CloakWantedPost | `0xff8c6ba073df924d105c54145744b2f839529ff3` |
| CloakFactory (today, kept) | `0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12` |

Gloam's own code deployed by Cloak with it (out of scope, Gloam's): `GloamFundsVerifierFinal`
`0x97702dc376c4479f98a1f48c80b9cc28f45fdce4` and `GloamReceiptVerifierFinal` `0x7c9381d7472c271a8c0f5186429a41e5cac9a76a`.

**After the deploy (Dec 12 and 13):** the owner wallet (`0x430c0A8547674ac2Fc09ad55eaF71FaAfB6bDf16`) accepted both new
CloakConfigs and both vault guards, so each vault is owned by its guard and each guard by the owner wallet. The old
launch vault's deposit limits are 0 for every asset (withdrawals and moves out stay open), and the old ecosystem
vault's were already 0.

## Compiler settings

| Tree | solc | EVM | Optimizer | via-IR |
|---|---|---|---|---|
| `contracts/` | 0.8.24 | shanghai | 200 runs | on |
| `contracts-v4/` | 0.8.26 | cancun | 200 runs | on |
| `contracts-gloam/` | 0.8.24 | shanghai | 200 runs | off, except `CloakGovernor.sol` (on, it is over the size limit without it) |

The deploy record writes these per tree, read from each `foundry.toml`.

## Deployment and roles, also in scope

- `e2e-gloam/deploy-baseline-mainnet.mjs` and `e2e-gloam/v2factory.mjs`: what is deployed, in which order, with which
  settings, and the 21 read-back checks at the end. On the real run two of them stopped it: they expected the vaults
  already handed to their guards, which only happens once the owner wallet accepts. That check was corrected after the
  deploy (commit `6e3274f`); the deployed contracts are unaffected, and the record was rebuilt and checked against the
  chain.
- Who owns what after the deploy: the owner wallet takes the two new configs and both vault guards (two-step), the
  keeper is named in the buyback, the governor's guardian is the owner wallet, the owner wallet lists OTC tokens and
  sets OTC fees, which go to the buyback. Please flag anything in how roles are
  assigned.

## Out of scope

- **Gloam's vault, circuits and keys** (`vendor/gloam`, pinned at `5e82e3c`). Audited by Gloam's auditor. Cloak's two
  vaults inherit Gloam's `ShieldPoolCore`, so only Cloak's additions in `CloakLaunchVault` and
  `CloakEcosystemVault` are in scope.
- **Third-party libraries** used as they are: Uniswap v4-core and v4-periphery, forge-std.
- **Code in the source folders that mainnet doesn't deploy:** `CloakSeeder`, `CloakFeeLocker` (no fee locker on mainnet;
  the hook pays creators), `CloakSpotBook` (spot sales left the site), `CloakLaunchpadCheck`,
  `contracts-v4/src/experiment`, and the test helpers `TestToken`, `TestPoolSeeder` and `TestPriceMover`.
- The TypeScript SDK, keeper, relay and site.

## Running the tests

```bash
git clone https://github.com/cloakonelysium-beep/Cloak && cd Cloak
git checkout d429222038f0877ce35d5e641175359e3903d69e
git submodule update --init --recursive
(cd vendor/gloam/contracts && forge build)
(cd contracts && forge test)
(cd contracts-v4 && forge test)
(cd contracts-gloam && forge test)
```

Use Foundry 1.5.1 (`foundryup -i 1.5.1`), the version the deploy and CI use: newer anvil builds don't fork Elysium
correctly. `contracts-gloam` at full invariant depth takes over 40 minutes; `FOUNDRY_PROFILE=ci forge test` runs it shorter.
`contracts-v4`'s mainnet tests run against a fork of Elysium mainnet and need `MAINNET_RPC`. The SDK, MCP server,
keeper and site tests: `pnpm install`, then `pnpm --filter @cloakely/sdk test`, `pnpm --filter @cloakely/mcp test`,
`pnpm --filter @cloakely/web test` and `cd services/keeper && npm test`. The deploy itself, rehearsed on a fork of
mainnet: `node e2e-gloam/deploy-baseline-mainnet.mjs --rehearse`.

**CI:** `.github/workflows/ci.yml`, by hand (Actions, CI, Run workflow). The run for the freeze: [run 49086177041](https://github.com/cloakonelysium-beep/Cloak/actions/runs/49086177041), passed (Dec 13, main at `7c2b480`, Foundry 1.5.1)

## Earlier reviews

The public review log is in [`SECURITY.md`](../SECURITY.md).

## Contact

Bob, at [team@oncloak.xyz](mailto:team@oncloak.xyz), on the Telegram thread, or by DM to [@cloakonelysium](https://x.com/cloakonelysium) on X.
