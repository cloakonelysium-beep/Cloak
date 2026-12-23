# Cloak: audit scope for the post-quantum baseline

**Repository:** https://github.com/cloakonelysium-beep/Cloak, branch `main`
**Commit:** `d429222038f0877ce35d5e641175359e3903d69e`, the commit Elysium mainnet was deployed from on Dec 12, 2026
(blocks 23,463,847 to 23,464,628). Mainnet's contracts were replaced on Dec 23 from later commits, listed under "Deployed
on Elysium mainnet" below: `git diff d429222 -- contracts/src contracts-gloam/src contracts-v4/src` shows what changed.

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

Deployed Dec 23, 2026 from commit `d3a398e`, by `0xBCB87773362387812532a1403d8F75D4E13F259d`. Every contract is
source-verified on the Elysium explorer. The five Ramses launch contracts were replaced later that day, from commit
`55d1b6e`. The full record, with blocks and settings: `deployments/elysium-mainnet.json`.

| Contract | Address |
|---|---|
| CloakLaunchVault | `0xb26a10ed04513038f5164f7e6079411bfc7cef30` |
| CloakLaunchVault guard (VaultOwnerGuard) | `0x053dababd59dcd88841e4ab6c944a46bbb97281a` |
| CloakEcosystemVault | `0x0d5e6b06d1faa0c078b4322563662856e6358261` |
| CloakEcosystemVault guard (VaultOwnerGuard) | `0xf4fdbe90e9b5a40073ddbe255f86a69350378ca6` |
| CloakVaultMove (old launch vault) | `0xeb4b6b632eaf9be9324d530b363a124c6d3ab97e` |
| CloakVaultMove (old ecosystem vault) | `0x9004dd00eabc1db805823d08ed1bfe638493324e` |
| CloakFactory (premium) | `0x22859119b5cd2b40b4d82de5002739a96800a2b9` |
| CloakConfig (premium) | `0xb720b921ce846cbffc10163f1eb55a83654fa0e9` |
| CloakV4Hook (premium) | `0x7E763b81C51fdA6F68FF0AF18151404a451EAA80` |
| CloakFactory (Ramses) | `0xa281E0E615A54e56cF433BBdFAf068F67E7780f6` |
| CloakConfig (Ramses) | `0xd019bb1543db84C7Bc7fD53a93242EE24A3E0e86` |
| CloakRamsesSeeder | `0x98f5808eC091097946200E0EdBF612f037104C2E` |
| CloakV4Hook (Ramses backup) | `0x3f98bc9a9E2E01DedB315ec01550a876f7EbeA80` |
| CloakVestingDeployer (premium) | `0x17c2e8c6e0f5fd21f7649dd8c68d8499c7afe0bb` |
| CloakVestingDeployer (Ramses) | `0x3D18e9F3A966DCccb141A21EddC634F2B184eDD6` |
| CloakPremiumConfig | `0xacbe841b66cc5deef1b0dff8777b57782cc6fe8c` |
| CloakFundsGate | `0x866f8c90262159e597eb442fba02a36f4da996c9` |
| CloakReceiptCheck | `0xc8c5fad5b7962bfc2f877a34914cdb3b1a1e11e2` |
| CloakDropFactory (premium) | `0x428d88a8e9e5f4585302af00a401018731c436d0` |
| CloakEscrowDropFactory (premium) | `0xab66ffc629abed69ae767d2048a84b0b499d3119` |
| CloakRouter | `0xf9e30f01ef3b385464a2267e928c8deab4de2b1d` |
| CloakRoutePools (library) | `0x6423cf5ce19899bc54203c063314b53362cff20d` |
| CloakRouterSettings | `0x19ba04a17ccd3e3f84760a5c92a850b7bdb73163` |
| CloakQuoter | `0x3e13fca28871ac48ea2ec98f93ca9d0cb916432c` |
| CloakTradeFee (sales) | `0xba1ce78df29d74448456a0fe593a64307cece020` |
| CloakTradeFee (swaps out of Gloam's vault, named CloakBuyFee) | `0xcc3be67c864c4399800c599c6135bdb4134e3dc5` |
| CloakBatcher | `0xa0e2346a5b54bb02e1e6d5c1b9b1d3ad1c198a8f` |
| CloakReceive | `0xb65c7d71a079a7f85696e40c7dc6f4a509023ee6` |
| CloakBids | `0x2d81166dc3da14b181cd37bdab91406c3f0dce99` |
| CloakBuyback | `0xd4ad21a5d1e6bb5ec6f9da1d461bef1d2011461d` |
| CloakGovernor | `0x566c8b7b7639664780c5bfb915dd7f11484608cc` |
| CloakOtcTokenList | `0x0ac80f5423d50c8d7377bd186c5f466bb123dab1` |
| CloakOtcTokenSaleFactory | `0xe4cf6d5c0b7e730be1c622d586b918a1e5370207` |
| CloakDealLink | `0x2d3e96a0353a9b698a0bbb49049bd285999cc8dd` |
| CloakWantedPost | `0xe81d8ac128d2e87823d0917f4c95ca006b46ad3e` |
| CloakFactory (today, kept) | `0x01BbBA502E4a9bef60F261Cf04d8D04e48F2fB12` |

Gloam's own code deployed by Cloak with it (out of scope, Gloam's): `GloamFundsVerifierFinal`
`0xbb48c94f61050334dec87060c96990e4d31b18f8` and `GloamReceiptVerifierFinal` `0xb9afcbb485d40cfa090e7c71e539c28780d338c1`.

The set before it (Dec 12) is in `docs/MAINNET-CONTRACTS.md`.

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
