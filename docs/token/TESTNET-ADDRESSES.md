# Cloak on Elysium testnet: contract addresses

Elysium testnet, chain id 99801. Explorer: https://elysium.kinetiq.xyz/testnet-explorer. Everything here is testnet
only, and none of it holds real money. The source of truth is `deployments/` and the SDK's testnet entry
(`packages/sdk/src/deployments.ts`, chain 99801). This list is copied from them on Dec 4, 2026.

**Legacy** marks a contract that was replaced: it stays on chain (nothing can switch a contract off) and keeps serving
what was made with it, such as earlier launches' tokens and pools, but nothing new is made through it. Since Dec 4
every new launch is a premium launch, and private trades go through router V5.

## Wallets

| Role | Address |
|---|---|
| Main wallet (deployer, owner, treasury, guard controller, governor guardian) | `0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6` |
| Keeper and relayer (Render), the buyback's keeper since Dec 4 | `0x04B675C9994e5936Bff2571b8739D41224fCB474` |

## $CLOAK (test)

| Contract | Address |
|---|---|
| TestCloak (tCLOAK) | `0xf1d464a1588f2ecf0be4e83516f15bbc207b2c3d` |
| CloakBuyback | `0x3af8fd3dd678671990e80bbfc57d9eacdbfa522f` |
| CloakBurner | `0x17d958f94d5cfaf4536d4646c26d12b3b2f3237f` |
| CloakGovernor | `0xde689841e8f3b17e4a3d08ae8f944a6b1f5ce663` |
| CloakPremiumConfig (15% for 1M tCLOAK) | `0x6ff2fd609eb06e85ecd024f891df8f12e30371ca` |
| HYPE / tCLOAK pool | PoolManager `0x51027076df8416e42ea8438b27a0c433d9662e68`, 0.3%, tick spacing 60, no hook |

## Vaults

| Contract | Address |
|---|---|
| Cloak's test vault (Gloam's open-source vault, run by Cloak: HYPE, USDC, KNTQ, tCLOAK from Dec 6) | `0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678` |
| CloakLaunchVault (**Legacy**: earlier launches' tokens) | `0x0b7b1b12fb05fa433ec157d0d097f20fe1270f56` |
| CloakLaunchVault2 (premium launches) | `0xde0ee791f0c9c89111bceedb54f1e767508709c2` |
| CloakEcosystemVault (**Legacy**: keeps KNTQ; new listings go to vault 2) | `0x5235f1e5a1c3f284f67ba6361846b71e9f3ea336` |
| CloakEcosystemVault2 | `0x65c8c9b2b4a1fc47ffc41910a97dea646efa1cc0` |
| Memo board | `0x7612118bDE6e371a79A909dF6abCD981e5320cbC` |

## Trading

| Contract | Address |
|---|---|
| CloakRouterV5 (the app's private trades, with the CL route since Dec 6) | `0x2b6603ebcc685997b08e4d7d23206bae53172ed1` |
| CloakRouterSettings | `0xaaf2a38221cdc60679718561a0f891672530cb96` |
| CloakRoutePools (router V5's linked library) | `0x3d204433907ad01df5377077346a129023ea705a` |
| CloakRouterV5, first (**Legacy**: replaced Dec 6) | `0xfd04912b8f244ff6b87fa98adab56e979e76c254` |
| CloakTradeFee (0.25%, paid to the buyback) | `0xb9c2b863c4fbf2fb3badffce78b7cf73b33f04af` |
| CloakRouterV4 (**Legacy**: replaced by router V5) | `0x79da9a53d719e420b13d260e13061d85b6edc867` |
| CloakLaunchSwapV4 (**Legacy**: replaced by router V5) | `0x3a100249a9cd1757fedf7740ffa583cb0300c218` |
| CloakGloamBatcherV4 | `0x5f96d587364b90da6ef03704c19f688f43759baf` |

## Launches and drops

| Contract | Address |
|---|---|
| Launch factory (v2) (**Legacy**: replaced by CloakPremiumFactory) | `0x395db13360cf54d3dbc583a68ca956a407aef4d4` |
| Launch config (**Legacy**) | `0x716eb18ec96b21a134b8affe0daa6fa968bbb1a3` |
| CloakV4Hook (**Legacy**: earlier launches' pools) | `0x04295229378E13f8bddE3014089b2C6625806A80` |
| CloakPremiumFactory (premium launches) | `0x4a862d6498d915231ab5b9e53731ca447df86f98` |
| CloakV4Hook (premium launch pools) | `0x93EF85014e65C5F06E890d707F403C644251aA80` |
| Premium drop factory (every new NFT drop) | `0x9a66137517c1951da295c97c85cc61eb72262539` |
| Drop factory (WL spot sales only: the spot book accepts only its drops; **Legacy** for NFT drops) | `0x7981e75475ede391153adcbee7ff876923afefe5` |
| Premium escrow drop factory (every new auction of existing NFTs) | `0x0d0fb64120ac78ec281b2a42b96e14ede628bc10` |
| Escrow drop factory (**Legacy**: replaced by the premium escrow drop factory) | `0xac4cc1fe9dd62a9a8101fa763a11f3a4530a3ec3` |
| Spot book (WL spot sales) | `0x8da43271d9fd55c6bebc03372f17dc0d021175f7` |

## Private actions

| Contract | Address |
|---|---|
| CloakGloamBids (private bids on NFT drops and earlier launches) | `0xf356b11b723a2a497b4ffaf83ba2548dbc92bcfb` |
| CloakGloamBids on launch vault 2 (premium launches) | `0x629ef526b0844c541940161d333ea1d85aa41156` |
| CloakFundsGate (holder and allocation gates) | `0xe2e5c9531348197e7913a0464961c7fdd2a23deb` |
| CloakReceiptCheck | `0xa25ad83921e85d4a6490fb1fc82eeffcaa1162d4` |
| CloakGloamReceive (receive addresses) | `0x11ef5ff51002f7dc1adb7d60b8c569d61486c9f6` |

## Tokens

| Token | Address |
|---|---|
| WHYPE (testnet) | `0xe44b27113D4b947c0B1bDf4a93878D0e115f4bdD` |
| USDC (testnet) | `0x7D29d8047B905000459c0E80c34a26CeedcB47b2` |
| KNTQ (test) | `0x2bd92af06c47a8ad26101a7e2084aff66b5f2c1f` |
