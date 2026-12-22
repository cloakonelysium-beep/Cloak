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
| CloakFactory (every launch premium), from block 37511398 / CloakConfig / CloakV4Hook | `0x6a2b543b394ca74dac99600c8ebb5684871e4692` / `0xea96c52cb55938d21dc691af0ca78025d43c873d` / `0x71BF061890c32f7bd296f87863c1255e49a1aa80` |
| CloakPremiumConfig (15% for 1M tCLOAK) | `0xab8af9ac13c209bf52e07d38c97288c42c5c97a7` |
| CloakLaunchVault / its guard | `0x9feb90560dd448d64dbcc845bde41dbf57213ab0` / `0x8e0f57387c8d64d15dbb82d86f7f2493e1706859` |
| CloakEcosystemVault / its guard | `0x5f230dd10e00eae0362ce4d60372e9b105b71975` / `0x982a891ca947d6416bbb502525172aeb7ab9e232` |
| CloakRouter / CloakRouterSettings / CloakTradeFee / CloakQuoter | `0xcb2636fcb7c9ee2a65174339cfc1f9cee7348a19` (several notes in one trade, Dec 22; before it `0x1172b5f9e18a03f40dca9bca5aea875567ec3198`) / `0x3c91db11280ebc267a9ec061efab9edd83722d31` / `0x6123330a8a5484156e1da5013bf548833fbdff6c` / `0x2c71e7f158175511ac140303477fb50d0e052736` |
| CloakBatcher / CloakBids / CloakReceive | `0xb1cf87cff57136ffe8202a0333dfd557a488a629` / `0xd25b8045782b499d3b1aa9ebe4b953c226ffdc32` / `0x03098af800f15b6b9805fabb6c17fb64fcd4d08f` |
| CloakFundsGate / CloakReceiptCheck | `0x556a92030fd7b8906e9f351f134fb735e0698423` / `0x6127dad0e60a6bfc8fda71836a1c0705217df899` |
| CloakDropFactory / CloakEscrowDropFactory (premium) | `0xfd1702818c941b9f3fbaefebb6bba7f414c55b84` / `0xfe2bdf469643ad22765fcc785ca778defdc6a094` |
| Cloak OTC: token list / sale factory / deal links / wanted posts | `0x6e80bee7387a977cbd8ee09b250c929bd9927205` / `0xeb12715b8ac84e7436b1f32695be002ebf7a2be6` / `0xba256c46a195fd56d259ac3a43956e797b531540` / `0xa7adce23b705edaf5d100d8e5ffa563ad512e09a` |

## $CLOAK (test)

| Contract | Address |
|---|---|
| TestCloak (tCLOAK), kept | `0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d` |
| CloakBurner, kept | `0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f` |
| CloakBuyback | `0xa942b26751a004e8ce083b7be7fb25fd8c82c1e2` |
| CloakGovernor (lockers earn HYPE, D-17) | `0x10e8fa8459ccd4eafc0f935b02d9a9d5d2ac31bd` |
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
