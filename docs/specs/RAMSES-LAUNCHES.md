# Launches into Ramses pools: spec

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Status (Dec 13): **built and live on mainnet** since the post-quantum switch (since Dec 23 the Ramses factory `0xa281…80f6` and seeder `0x98f5…4C2E`), with no Ramses launch made yet. The original status: spec on branch `ramses`, Dec 4, 2026; corrected Dec 5 from Ramses' docs and the chain. Decision (Bob, Dec 4): the first Ramses
integration is launches. A Cloak launch can settle into a Ramses concentrated-liquidity pool instead of Cloak's own
Uniswap v4 pool, and Cloak and Ramses can market it together to new projects. Other privacy tooling for Ramses comes
later, if the Ramses community asks for it. Router V5 routing through Ramses pools is already on this branch, parked
(`CloakRoutePools.sol`, untested): it becomes part 3 below.

Testnet first, then mainnet only with Bob's approval (D-05, D-08).

**Built so far (Dec 5, on this branch):**
- `contracts/src/CloakRamsesSeeder.sol` (section 2), fork-tested against Ramses' real contracts:
  `contracts/test/CloakRamsesSeeder.t.sol` (16) and a whole premium launch, `contracts/test/RamsesLaunch.t.sol` (4). A fresh
  market costs about 5.6M gas, a settlement about 6.2M.
- Router V5's Ramses route (section 3): HYPE is wrapped with the WHYPE each CL factory is approved with in the settings
  (Ramses pairs with Elysium's WHYPE, not the router's own), and the router takes HYPE from it only during that unwrap.
  `contracts-gloam/test/RouterV5Ramses.t.sol`: 40 pass on Ramses' real factory and WHYPE. Router: 21,269 bytes.
- The Ramses premium factory deploys through the same path as the v4 one (`deployV2Factory({ ..., ramses })`), and
  `deployMainnetV5({ ramses: true })` deploys it before launch vault 2, which lists both premium factories from the start.
- SDK: Ramses launches list, create (`createLaunch({ ramses: true })`), read as `pool: "ramses"`, pay creator fees through
  the seeder, and trade privately (market from the seeder, quotes from Ramses' QuoterV2, router kind 2). Keeper:
  `RAMSES_LAUNCH_FACTORY` opened, settled and admitted like premium launches. Site: the create page's Pool dropdown
  (Uniswap v4 by default, or Ramses, with an i on each), and a Ramses launch's chart, pool card and labels.
- `e2e-gloam/part32-ramses-launch.mjs` (retired, `e2e-gloam/RETIRED.md`) passes on a mainnet fork (362 s): a private holder bid through the relay, drand
  reveals, settlement into the 2% pool at the clearing price, the keeper's admission, the bid finished into launch vault
  2, private trades both ways through Ramses with the trade fee to the buyback, public claims, the creator's fees
  (80 / 20), and a pool made early moved to the clearing price.
- Still to do: the mainnet deploy script's Ramses addresses, the DeFi Llama adapters, /security, the docs, and a
  security review of the new code. Testnet waits on Ramses (no testnet deployment, see section 5).

## 1. What Ramses is on Elysium (read from the chain, Dec 4)

From Ramses' docs (https://www.ramses.xyz/docs/contract-addresses), each address checked on Elysium mainnet:

| Contract | Address | Checked |
|---|---|---|
| RamsesV3Factory | `0x29cd8852FF040CfE74fb20277A121eD1293AFb41` | `createPool(tokenA, tokenB, tickSpacing, sqrtPriceX96)`, `getPool(a, b, tickSpacing)`, `tickSpacingInitialFee`, `feeProtocol`, `voter`, `accessHub` |
| RamsesV3PositionManager | `0x6F17dB548544a19162E82b20c67aBee99960a89a` | `createAndInitializePoolIfNecessary`, `mint`, `collect`, `getReward`, `positions` (positions are NFTs) |
| SwapRouter | `0x0B4478e810D48B5882D4019D435A2f864Bab4F39` | has code |
| QuoterV2 | `0xAdAe75447D112cfC401C952744de3E6d32456465` | has code |
| AccessHub (Ramses admin) | `0x002233Da1C54E3ABbF98b58B18C2b0DC29885b89` | the factory's `accessHub()` |

What the chain says:
- **Anyone can create a pool.** A `createPool` call from a random address succeeds (eth_call, Dec 4).
- **Fee tiers on Elysium, by tick spacing:** 1 = 0.01%, 5 = 0.025%, 10 = 0.05%, 50 = 0.3%, 100 = 1%, 200 = 2%,
  300 = 3%, 500 = 5%. Fees belong to the pool and Ramses' admin can change them. Pools are keyed by tick spacing, not by
  fee.
- **Gauges exist on Elysium, but only where Ramses' admin adds them.** The factory's `voter()` reads zero, yet Ramses'
  Voter on Elysium (`0x136d9D100A7e0363fd521b483F5FaE2B94d8fA09`) holds 15 gauges, all live, on V3 pools from this
  factory (Dec 5). Gauges are added and removed through Ramses' admin (the Voter's `accessHub` is the AccessHub above).
  Their docs say manual voting runs on HyperEVM only. A new pool starts "fee-only": by Ramses' docs, LPs keep 95% of
  swap fees and the protocol takes 5% (`feeProtocol` = 50,000). In a gauged pool, by default, voters take 100% of the
  fees and LPs earn RAM emissions instead.
- **No hooks.** Ramses pools are Uniswap v3-style pools. Nothing runs on a swap but the pool itself.
- **Pairs use real WHYPE** (`0xbA876237B0F021A6c6D852d6c26E107997cC5E81`), not native HYPE as Cloak's v4 pools do.
- **Ramses' swap page is also an aggregator.** On Elysium it quotes Ramses' own pools and KyberSwap, 0x and Enso (read
  from the page's code, Dec 5), so it trades tokens whose liquidity is elsewhere. Checked with KyberSwap's Elysium API on
  Dec 5: HYPE to $CLOAK routes through Montra's pool, and HYPE to ECASH and RLY through **Cloak's own hooked launch
  pools** (pool ids read from the hook). Ramses' docs don't mention this.
- **Pool types:** Classic (Uniswap v2 style, volatile or stable), concentrated (Uniswap v3 style, by tick spacing) and
  DLMM (price bins). Launches use concentrated pools.

**So why launch into Ramses at all?** Not to be tradable on Ramses: every Cloak launch already is, through its
aggregators. A Ramses launch puts the liquidity in a Ramses pool, which counts as Ramses' volume and depth, can earn
Ramses rewards if they add a gauge, and is what Ramses can list and co-market. That is the partnership's value. A
creator who prefers Cloak's anti-snipe fee and private-only option keeps a Cloak pool, and still trades on Ramses' app.

License: Ramses' code is kBUSL 1.1, source-available, turning into GPL 2.0 on Oct 31, 2028. Until then nobody may
"deploy or use" it, or a derivative, in production (mainnets and testnets) without their approval and a commercial
licence (https://www.ramses.xyz/docs/busl). The docs don't say whether calling their deployed contracts counts as
"use". Cloak only calls Ramses' deployed contracts and deploys none of their code, so it should be fine, but get it in
writing (their licence contact is management@ramses.exchange).

Launchpads: Ramses' "For Launchpads" page (https://www.ramses.xyz/docs/for-launchpads) says pre-launch teams can apply
through a form, and that a launchpad sets up its own fee split ("Ramses does not pay it automatically"), which is what
the seeder's `collect` does. That page lists Arbitrum, HyperEVM, Polygon and Robinhood Chain, not Elysium.
Who changes a pool's fee: Ramses' `SWAP_FEE_SETTER` role (their audits page). Audits: Consensys Diligence (Ramses V3, Aug 2024) and Code4rena (Oct 2024).

## 2. The launch: a Ramses seeder

A Cloak auction opens its market through its factory's **seeder** (`IMarketSeeder.seed(token, tokenAmount, price,
lpTo)`), called once at settlement with the LP budget (HYPE and tokens) and the clearing price. Today's seeder is
`CloakV4Hook`. Launches into Ramses get a second seeder and a second premium factory, the same code as
`CloakPremiumFactory`, built with the new seeder.

**`CloakRamsesSeeder`** (new contract, no owner):

1. **Wraps the HYPE** into WHYPE.
2. **Opens the pool:** `factory.getPool(WHYPE, token, SPACING)`. If no pool exists, it calls `createPool` at the
   clearing price.
3. **Moves a pre-made pool to the clearing price.** Pool creation is open to anyone, so someone can create the pool
   first, at a bad price, before the launch settles. **The seeder must never revert:** `settle()` calls it with no
   fallback, so a seeder that refuses leaves the auction stuck with everyone's deposits. Instead, before adding
   liquidity, it swaps the pool to the clearing price (`sqrtPriceLimitX96` = the clearing price), with tokens from the
   LP budget. That can't cost the launch anything:
   - **Too cheap** (the token priced under the clearing price): moving up means buying tokens from liquidity above the
     price. Nobody holds the token before settlement, so there is none, and the move is free.
   - **Too expensive:** the only liquidity there can be is someone's WHYPE below the price. Moving down sells the
     launch's tokens into it at prices above the clearing price. The launch gains WHYPE, which goes into the position,
     and the one who made the pool pays.
   - **Already at the price, or no pool:** nothing to move.
   Tests must cover all three on a fork, including a pre-made pool with WHYPE liquidity spread across many ticks.
4. **Adds the liquidity** as one full-range position (the lowest to the highest usable tick), minted to the seeder,
   which keeps the position NFT for good. Liquidity is never withdrawn, the same promise as today's "locked forever".
5. **Records the launch** (`Listed(token, pool, tokenId, ...)`), which the SDK, keeper, volume page and DeFi Llama
   adapters read.

**Fees.** Anyone can call `collect(token)` at any time. It collects the position's fees (both sides) and splits them
like today's hook does: 20% to Cloak's treasury (`PROTOCOL_SHARE_BPS`), 80% to the launch's creator. A creator whose
address refuses a transfer claims later, as with the hook. If Ramses ever turns on gauges for Elysium, a gauged pool's
swap fees go to voters (0% to LPs), and the position earns RAM emissions instead. So `collect` also claims
`getReward(tokenId, ...)` and splits what it gets in the same 20 / 80.

**Tier.** Every Ramses launch opens in the **2% pool (tick spacing 200)**, the closest to today's launch pools and to
Montra's. Decided by Bob, Dec 5. If that pool can't be opened (someone made it first and stuffed it with positions so
moving it runs out of gas, security review R-2), the launch opens in the 1% tier instead. If both are blocked, the
auction opens a Cloak v4 pool at the clearing price (audit H-04). If that pool refuses too, `settle` reverts and anyone
can call it again; only 3 days after the reveals does the launch fail and refund everyone (December 2026). Only two Ramses tiers, not the four first planned
(audit fix review H-09): four blocked tiers used 28M of a transaction's 32M gas and left too little for that backup. Ramses' admin can change a pool's fee later; the seeder doesn't depend on the number.

**What is lost compared with Cloak's v4 pools:**
- **No anti-snipe fee.** Today's hook starts high and decays, so racing the listing costs the racer. Ramses pools have
  no hooks. The sealed auction already sets the price, so the snipe window is smaller than on a bonding-curve launch.
  But it exists, and the launch page should say so.
- **No private-only (GLOAK-style) pools.** That needs a hook.
- **Ramses' admin can change the pool's fee, and can put a gauge on it**, which sends its swap fees to voters and gives
  the position RAM emissions instead. Cloak can't stop either. This goes on /security and the create page.

## 3. Private trading of Ramses-launched tokens

- **Launch vault 2 admits the new factory** through its 3-day public timelock (`queueSetting(addFactory)`). This is
  exactly what the timelocked factory list was built for, so no new vault is needed.
- **Router V5 routes through Ramses pools.** The parked work on this branch (`CloakRoutePools`, a CL kind in the
  router, `CloakRouterSettings` approving a CL factory with its lookup) is finished and tested. That makes the router a
  new deployment, because routing kinds are code. Approving Ramses' factory in the settings waits 3 days in public, as
  every loosening does.
- **SDK:** the market for a Ramses launch is its Ramses pool. Quotes come from Ramses' QuoterV2, and trades use the
  router's CL route. The private bid helpers return winnings to launch vault 2, unchanged.
- **Keeper:** unchanged for settling. The keeper loop admits the new factory's launches to launch vault 2, as it does
  for premium launches today (`launchVault2Factories`).

## 4. The app

- **Create page:** the creator's choice, per launch (Bob, Dec 5), of where the launch's liquidity goes, "Cloak pool
  (Uniswap v4)" or "Ramses". Both trade on Ramses' app and other aggregators. Ramses is described plainly: the
  liquidity sits in a 2% Ramses pool, co-marketed with Ramses, possibly Ramses rewards, but no anti-snipe fee.
- **Launch page:** a "Trade on Ramses" link once settled, and the pool's fee read from the pool.
- **Volume page, DeFi Llama adapters and /security:** the new seeder, factory and pools added next to the v4 ones.

## 5. Tests before testnet

- Unit tests on a fork of Elysium mainnet against Ramses' real factory and position manager:
  - a seed at the clearing price;
  - a seed into a pool someone made first, too cheap and too expensive, with and without WHYPE liquidity in it (moved
    to the clearing price, never reverting, the launch never worse off than with a fresh pool);
  - fees collected and split 20 / 80 on both sides;
  - the creator's claim when its address refuses a transfer.
- Router V5 with the CL kind: the existing V5 tests, plus exact-output CL routes and a CL route between a Ramses-launched
  token and $CLOAK on Montra (two kinds, so two swaps, as the app does).
- **End to end on the mainnet fork** (like `part30-mainnet-v5.mjs` (retired, `e2e-gloam/RETIRED.md`)): a premium launch into Ramses with a private holder
  bid, settled by the keeper, admitted to launch vault 2, traded privately through the router.
- **Testnet:** Ramses' contracts exist only on Elysium mainnet (Ramses confirmed, Dec 7), and their licence rules out
  deploying their code ourselves. So the parts that call Ramses run on a fork of mainnet, against Ramses' real
  contracts (`part32`, and the fork tests). Cloak's own side follows the usual path: the `ramses` branch first, then
  `continuous-innovation` (testnet).
- **Mainnet:** waits for the post-quantum vaults (Bob, Dec 7). Nothing Ramses goes to mainnet until Gloam's new vaults
  are live (`docs/specs/POSTQUANTUM-CONTRACTS.md`). Private trading needs router V5 and launch vault 2, and launch vault
  2 would be a new BN254 vault.

## 6. Questions

For Ramses (answered by Deez, Dec 7):
- Is there an Elysium testnet deployment? **No, Ramses is on mainnet only.**
- Written OK on the licence for an integration that only calls their contracts. **"Totally fine to build on top as
  we're hosting the liquidity."** That's informal. A line from management@ramses.exchange would be firmer before
  mainnet. Bob's call.
- Will a Cloak launch pool get a gauge, and can it stay fee-only? **Gauges are turned on pool by pool, usually when a
  partner co-bribes and Ramses matches. Elysium has no vote direction, so RAM goes straight to the pool. Gauges are
  flipped around the epoch switch (Wednesday 7pm ET). A launch can stay fee-only.** Who gets what: **"The LP receives
  the RAM emissions on Elysium. (xRAM voters receive fees only HyperEVM)."**
  - **Still unclear:** whether LPs in a gauged Elysium pool also keep the swap fees. Check one of the live Elysium
    gauges on chain, or ask. `CloakRamsesSeeder` already has `collectFees` and `collectRewards`, both split 80 / 20, so
    it's covered either way.
- Will they list Cloak-launched pools? **For now, send the token address and a PNG logo, and Ramses activates the
  pool.** They may automate it later. So each Ramses launch has a manual listing step.
- Co-marketing: **through @danielpagan, per campaign and timing, alongside the launch announcement.**
- A $CLOAK pool on Ramses: any seed works. **A small very wide position plus a bigger narrower one, and a 1% fee is fine
  for a volatile token.** Parked in `docs/ROADMAP.md` until Cloak has liquidity to seed it.

For Bob (answered Dec 5):
- The 2% tier for every Ramses launch: **yes**.
- Where the token trades: **the creator chooses, per launch**, on the create page (section 4).
