# Cloak on Elysium testnet: contract addresses

Elysium testnet, chain id 99801. Explorer: https://elysium.kinetiq.xyz/testnet-explorer. Everything here is testnet
only, and none of it holds real money. The source of truth is `deployments/elysium-testnet.json` (the baseline),
`deployments/elysium-testnet-pq.json` (Cloak's copy of Gloam's post-quantum stack) and the SDK's testnet entry
(`packages/sdk/src/deployments.ts`, chain 99801). This list is copied from them on Dec 11, 2026.

**Since Dec 11 testnet runs the post-quantum baseline.** Every contract is new under its plain name and source-verified
on the explorer. Testnet started anew: every earlier contract was cleared from the app, and only the two HYPE vaults are
kept, marked **Legacy**, because their money moves into the post-quantum vault. The contracts from before Dec 11 (router
V4 and V5, launch vault 2, ecosystem vault 2, the Gloam-named escrows, the earlier factories and governor) stay on chain,
since nothing can switch a contract off, but nothing points at them.

## Wallets

| Role | Address |
|---|---|
| Main wallet (deployer, owner, treasury, guard controller, governor guardian, the buyback's keeper) | `0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6` |
| Keeper and relayer (Render) | `0x04B675C9994e5936Bff2571b8739D41224fCB474` |

## Gloam's post-quantum stack (Cloak's testnet copy)

| Contract | Address |
|---|---|
| Post-quantum test vault, from block 35722977 / its guard | `0x7D52280545E1Ba80A057E7AA48d09567559Cc093` / `0x3945E399a0705d5776666ef469d7E65f31891889` |
| Move router (the test vault into the post-quantum vault) | `0x75751594F620A26b5Bb3B1626E5E570876654191` |
| DualProofVerifier / shield check | `0x76F57bEf84F45072bBffd41ec5500ac9522AD028` / `0x542E63B57cA88E4702392a81165dC8E85F41a428` |
| GloamProofStage (spends written in parts, the same address as mainnet's) | `0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2` |
| Memo board | `0x7612118bDE6e371a79A909dF6abCD981e5320cbC` |

## Cloak's baseline

| Contract | Address |
|---|---|
| CloakFactory (every launch premium), from block 35775431 / CloakConfig / CloakV4Hook | `0x7d8f788cdfeab0180410ce03600526619006314a` / `0x6cb407dc84fe1b9af402fefd8042f6064aeb8098` / `0xee04B45343b7da5212f8e206Fe57A65cDa556a80` |
| CloakPremiumConfig (15% for 1M tCLOAK) | `0x9bfc63bdff5223ed1f0b60e356c1f01016c7b7fe` |
| CloakLaunchVault / its guard | `0xbf261e0811f13dd8216fc1e29ecc2de89c266cc1` / `0x154b127f0138e131194fc4009c35c151d4e78ea1` |
| CloakEcosystemVault / its guard | `0x4a584c5718f98b350075b458d621c49cc92b9ded` / `0x5f9fc26ee7053aab97181094cd1f503c6fbb893d` |
| CloakRouter / CloakRouterSettings / CloakTradeFee / CloakQuoter | `0xdb273648647d8d42f79d4807ee1751cadb1a9a22` / `0x2409e3adadceffe1e9f52555d43799d62179af72` / `0x4ef34db07a3edeb4d05e819fc74d0e5be439ea9e` / `0x4d7eb44e930be7a570ca5c499534ecd36f94bf80` |
| CloakBatcher / CloakBids / CloakReceive | `0x649d7ce6a1c2d704c1a05c15cd1429c7b6487e6c` / `0x03a4563a71a2c2c0397e4183211b8424cc719400` / `0x0b18720cd4f0a4a7308ae27bf932d3a9be8f30be` |
| CloakFundsGate / CloakReceiptCheck | `0xfa6fc879788f4a447a791f8803b958ac929eb924` / `0x5b0c1155d9d9d8574c8dc9038891c6eb67a01eb0` |
| CloakDropFactory / CloakEscrowDropFactory (premium) | `0x7b8234af92bee858348d92b7a1bf612c61d943d9` / `0x81620fb7b74e711ca9042cb4ff0149442f6d0b48` |
| Cloak OTC: token list / sale factory / deal links / wanted posts | `0x6c4927ee0fcfcbfb44974888db9a9cbb790d3fbd` / `0xba6b3518ba4a766668b6d65880e2b20e8f19c102` / `0xc021b387fb87f7a4f5fe7ca6867c63b9b758b133` / `0x4143da124c840694c5318b0013147a0ae0d1c106` |

## $CLOAK (test)

| Contract | Address |
|---|---|
| TestCloak (tCLOAK), kept | `0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d` |
| CloakBurner, kept | `0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f` |
| CloakBuyback | `0x6c5ddaee0e48d6386f8517f701e2c51739b84b57` |
| CloakGovernor (lockers earn HYPE, D-17) | `0x5043997e59ece60402cb4e176bfb885cf68341a8` |
| HYPE / tCLOAK pool | PoolManager `0x51027076df8416e42ea8438b27a0c433d9662e68`, 0.3%, tick spacing 60, no hook |

The governor from before the baseline (`0xde689841e8f3b17e4a3d08ae8f944a6b1f5ce663`) still holds part C's last
conviction locks until they're released on Dec 12; nothing new goes to it.

## Legacy

| Contract | Address | Its money |
|---|---|---|
| Cloak's test vault (v2) | `0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678` | Moves into the post-quantum vault through the move router (the Portfolio card) |
| Cloak v1's HYPE pool | `0x3ACB22829bb422446caaDd8546e65ab530A53031` | Withdraws to a fresh receive address, then into the post-quantum vault (`MIGRATION-V1.md`) |

## Test assets

| Token | Address |
|---|---|
| USDC (Elysium testnet) | `0x7D29d8047B905000459c0E80c34a26CeedcB47b2` |
| KNTQ (test, anyone can mint) | `0x2bd92af06c47a8ad26101a7e2084aff66b5f2c1f` |
