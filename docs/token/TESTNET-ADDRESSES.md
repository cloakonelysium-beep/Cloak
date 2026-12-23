# Cloak on Elysium testnet: contract addresses

Elysium testnet, chain id 99801. Explorer: https://elysium.kinetiq.xyz/testnet-explorer. Everything here is testnet
only, and none of it holds real money. The source of truth is `deployments/elysium-testnet.json` (the baseline),
`deployments/elysium-testnet-pq.json` (Cloak's copy of Gloam's post-quantum stack) and the SDK's testnet entry
(`packages/sdk/src/deployments.ts`, chain 99801). This list is copied from them on Dec 22, 2026, after the redeploy that day (`docs/DEPLOY-LOG.md`).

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
| CloakFactory (every launch premium), from block 37702708 / CloakConfig / CloakV4Hook | `0x86a19148347b1df97e15240b746f173b3007094f` / `0xcb6cbf9a7984492a11eedbbdd43eb808c6289595` / `0x70Bd68A2141743c6258B18FDfdB7cE8106aCaA80` |
| CloakPremiumConfig (15% for 1M tCLOAK) | `0xd90df3968f1777c8310d8d2450bb590140452c4e` |
| CloakLaunchVault / its guard | `0x110a43c550049fe3fb3ea43c9c1559060f307d65` / `0x988d108e10efdd5f56eaf2192e25186f27ea3633` |
| CloakEcosystemVault / its guard | `0x17e0435cde5588b010d7f5811800afebab03225c` / `0x3448f1d4c2fdc652b2c8398f720a193c5c484cc2` |
| CloakRouter / CloakRouterSettings / CloakTradeFee / CloakBuyFee / CloakQuoter | `0x6e104863c64e99d3959e956e622bfb4c3655d1f5` (before it `0xff1ac5ab81e1f149aa734e0e27e72252a1124502`, `0xcf8d463ab990edb1f452d59f03f47da5061e2d39`, `0xcb2636fcb7c9ee2a65174339cfc1f9cee7348a19` and `0x1172b5f9e18a03f40dca9bca5aea875567ec3198`) / `0xb777801ad06ca045e06970ef6b24047e4674ae8d` / `0xc613bee2e7ba81bc7fbfcb6588627020dec58256` / `0xf341910cfd75a132126e643b1024d7fb350483c9` / `0x8438e50c019840ccbe3831c59fd7bf49c8dc8c54` |
| CloakBatcher / CloakBids / CloakReceive | `0x301b2014efb35ee9b4d93209aa17252b0491168c` / `0x5adc2e175cbac0600747ad083161336e78488866` / `0x3b1c6cea6efc0df33026297e0bc9d5f5233d5cbc` |
| CloakFundsGate / CloakReceiptCheck | `0x5af01e6200de0ef5e953204409f6859a58b56ecb` / `0xb090ce7dcf42e6118d7ae0ef5e104559f732e2bc` |
| CloakDropFactory / CloakEscrowDropFactory (premium) | `0x53f48611326542ec52f67d97cecd0aac092d98ba` / `0xfb6a60a5050f708a7a1625a727d91f9c0d6f933a` |
| Cloak OTC: token list / sale factory / deal links / wanted posts | `0xa9222f1808a7e4048d732433c85d5f219cc743c1` / `0xbb603e786812ea2ec8ecec80331dd55855cf37e0` / `0x906953c61a5066b672dfc6490acc449e4fed229d` / `0xd767ea258a5ede4d2fd4002f5b679d80c41948a9` |

## $CLOAK (test)

| Contract | Address |
|---|---|
| TestCloak (tCLOAK), kept | `0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d` |
| CloakBurner, kept | `0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f` |
| CloakBuyback | `0x7e12fef3232ec4f86a0624f4c3c73f46666fc8c6` |
| CloakGovernor (lockers earn HYPE, D-17) | `0xf80e89f6b626b2f29e84e60172c0d1b8e5b6f1d3` |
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
