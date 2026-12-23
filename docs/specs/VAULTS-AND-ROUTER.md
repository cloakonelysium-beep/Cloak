# Open listings and one router for every pool (spec, for Bob to review)

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Status (Dec 13): **superseded** by the post-quantum baseline, live on mainnet since Dec 12 under plain names (`CloakRouter`, `CloakLaunchVault`, `CloakEcosystemVault`). The original status: **deployed on testnet** (Dec 4, 2026, block 33869474; `deployments/elysium-testnet-router-v5.json`, router
`0xfd04912b8f244ff6b87fa98adab56e979e76c254`). Not on mainnet. Section 7 lists what was built and where it
differs from this design. Written Dec 3, 2026; decisions below. Builds on `CloakEcosystemVault`, `CloakRouterV4` and the
one-off `CloakRouterV4Montra` (on `cloak-token`).

## The problem

$CLOAK needed its own router subclass, because today's router only trades two kinds of pool: Uniswap v4 with no hook,
and v4 with Cloak's own hook. Every launchpad with its own hook (Montra, Ascend) or another exchange (V2 pairs, Ramses
V3) would need another subclass and another redeploy. And the ecosystem vault only lists tokens whose pool has no hook
and passes fixed liquidity and market-cap floors, so Montra tokens can't be listed at all.

**Goal:** once a token is approved in any of the three vaults, it can be swapped privately, as long as it has a pool of
a kind the router knows. Approving a token or a hook is a settings change, never a new contract.

## 1. How Gloam's vault admits a token (read from Gloam's code)

- Gloam's vault (`ShieldPoolCore`) only takes an asset that has a **deposit limit**: a cap per deposit and a cap in
  total. Listing a token *is* setting those caps.
- The vault is owned by `VaultOwnerGuard`. Its controller can only queue `setDepositLimit` (and `setWithdrawFee`)
  through the vault's **public 3-day timelock**, then execute it. **Lowering** a cap is instant. Nothing else (verifiers,
  ownership) can ever go through.
- Which tokens get queued is Gloam's own review. On chain, every asset starts small (HYPE 12 / 600, USDC 500 / 25,000,
  KNTQ 1,400 / 70,000, read Nov 30) and caps rise later through the same 3-day wait.

So Gloam has **no liquidity or market-cap rules in code**, but it **does cap every asset**. Caps aren't a restriction
for users (the app splits big amounts into parts); they limit the damage if a listed token turns out to be bad.

## 2. The ecosystem vault, version 2: list like Gloam

A new `CloakEcosystemVault2`, deployed next to the current one (which keeps working, with KNTQ in it).

**How a token gets in:**
1. Cloak vets the token's code (checklist below).
2. The approver (Cloak's owner wallet, later the Safe, later governance) **queues** the listing with its caps. It waits
   **3 days in public**, exactly like Gloam's.
3. Anyone executes it after 3 days. The token is in, and private balances, sends, links and swaps work for it.

**What changes from version 1:**
- No fixed liquidity, market-cap or "pool with no hook" rules. Whether a token *trades* is the router's job (section 3),
  not the vault's. The approver can still list only tokens with a real market; that's part of the vetting.
- Caps stay, set per token at listing (no fixed % of supply). Raising them waits 3 days; lowering or zeroing them is
  instant.
- Kept from version 1: the token must be real code, 6 to 18 decimals, supply under 2^128, never a Cloak launch token;
  the pauser can stop all listings; withdrawals never close; a listing is never removed (only capped to zero), so the
  router always knows a token's home.

**The vetting checklist (before queueing):**
- A standard ERC-20: no fee on transfer, no rebasing, no blocklist or pause that could trap the vault, `transfer`
  returning what it should.
- Who controls it: owner powers, mint, proxy or upgrade. Anything that can freeze or seize balances is a no.
- A real market (a pool of a kind the router supports, with depth), and a holder base that isn't one wallet.
- **Gloam first.** A token goes to Gloam's vault if Gloam will list it, since its crowd is the biggest. The ecosystem
  vault is for tokens Gloam won't list. If Gloam refused a token for a risk reason, that reason counts here too.

**One home per token.** A token lives in exactly one vault. If Gloam later lists a token that's already in the ecosystem
vault, the router keeps using the ecosystem vault (its listing comes first), and holders who want Gloam's crowd move
across themselves (withdraw and shield, or a migrator later). The approver checks Gloam's vault before queueing, so this
is rare.

## 3. One router for every pool and all three vaults

A new `CloakRouterV5`, deployed next to `CloakRouterV4` (which keeps working). The escrows, notes, refunds, exits and
Cloak's trade fee stay exactly as they are; only two things change.

### 3.1 Which vault an asset lives in

Checked in this order, read from the vaults themselves, no list of ours:
1. Cloak's launch vault, if it admitted the token (`isLaunchToken`).
2. Any of Cloak's ecosystem vaults, version 1 or 2 (`isEcosystemToken`).
3. Gloam's vault, if Gloam has listed it (a deposit limit above zero).
4. Otherwise the swap is refused up front (`NotListed`), instead of failing at the deposit.

Native HYPE is always Gloam's vault.

### 3.2 Each hop names its kind of pool

A route is up to 3 hops, each `{ kind, pool data }`:

| Kind | Pool data | Notes |
|---|---|---|
| `V4` | a Uniswap v4 `PoolKey` | the hook must be none, Cloak's, or on the **approved hooks** list |
| `V2` | a pair address | Uniswap V2-style pairs (the factory must be on the approved list) |
| `CL` | a V3-style pool address | Ramses and similar, added with Ramses (section 6) |

**Approved hooks and factories are a list, not code.** The approver adds one through a **3-day public timelock**
(adding is loosening) and removes one at once (tightening). Before a hook is added it gets a fork test against its real
pools: exact-output buys and sells, both directions, its fees inside the swap (as done for Montra).

**What still protects a trader, whatever the pool:**
- every hop must deliver at least what was asked, and the input can never exceed what the trader signed for;
- the router never sends arbitrary calldata anywhere: each kind of pool is code in the router, not a call it's handed;
- a bad hook or pool can at most make a swap revert or keep the small price buffer, never take more.

**Adding a new kind of pool** (say a new exchange design) is still a new router version, but that's rare. Adding a new
launchpad's hook or another V2 factory is a settings change.

### 3.3 Launch vault V2 and premium launches (added Dec 3)

Every launch now offers premium (D-18), and premium launches come from `CloakPremiumFactory`. Today's
`CloakLaunchVault` admits tokens from one factory, fixed forever, so a premium launch's token would not go private.
Shipped in the same testnet release as this router:

- **`CloakLaunchVault2`**: the same vault, admitting launches from a **list** of factories. Adding a factory waits the
  public 3-day timelock; removing one (no new admissions from it) is instant. Tokens already admitted stay.
- **A new `CloakV4Hook`** (same code) pointed at `CloakPremiumFactory`, since the hook also names one factory.
- **Router V5** checks launch vault V2 next to V1 in 3.1's first step.
- Old launches stay in the old vault and keep working.

Findings accepted for the beta are **not** part of this release.

### 3.4 Fees

Unchanged in spirit: a sale out of Cloak's vaults (launch or any ecosystem vault) into Gloam's vault pays Cloak's trade
fee (0.5%, `CloakTradeFee`), sent to `CloakBuyback` (D-06). Swaps out of Gloam's vault pay 0.25% (`CloakBuyFee`, Dec 23).

## 4. SDK: finding routes on its own

- **Listings from the chain:** launch tokens (the launch vault's admissions), ecosystem tokens (both vaults' lists),
  Gloam's assets (their deposit limits). No hard-coded token list.
- **Pools per token:** Cloak launch pools (the hook's record), Montra pools (its registry and each token's `poolId`),
  plain v4 pools Cloak knows of, V2 pairs from approved factories (`getPair`), CL pools later.
- **Quotes:** each candidate route is simulated (exact output), and the cheapest wins, usually through HYPE.
- The site's trade page and the MCP server use the same route finder.

## 5. What it takes

1. `CloakEcosystemVault2` and `CloakRouterV5`, with unit tests, fuzz, invariants (the router never holds money after a
   swap; one home per asset), and fork tests on mainnet against Montra's real pools.
2. Testnet first (D-05): deploy both, list tCLOAK and a test token, battle-test (D-08).
3. The SDK route finder; the trade page and MCP on it.
4. The keeper's relay allowlist gains the new router and vault.
5. Check with Gloam, if their relay or review needs to know about the new router.
6. Both into the audit scope before mainnet.

## 6. Later

- `CL` pools (Ramses V3) with the Ramses launch path.
- Moving a token's home between vaults privately (a migrator escrow), if it's ever needed.
- Listings by governance vote instead of the owner wallet, once governance binds by code.

## Decisions (Bob, Dec 3)

1. **Caps:** every new ecosystem token starts with small caps, like Gloam's, and they're raised later through the
   3-day wait as use grows.
2. **Who lists:** the owner wallet for now; governance later, once it binds by code and has been built well.
3. **Tokens Gloam refused:** Bob decides each one. If Gloam's reason doesn't hold up, the token can be listed here; if
   it does, it isn't.
4. **Order:** testnet first, like everything else (D-05). This spec is the design; the build goes on the testnet list.
5. **Numbers are settings (D-16).** Every figure in the new vault and router (caps, the trade fee, the price buffer,
   the hop limit) changes through a public 3-day timelock, tighter at once, within hard bounds in the code. No
   redeploy to raise a cap or move a fee, so governance can take these over later.

## 7. What was built (Dec 3, testnet first)

Contracts in `contracts-gloam/src`, none on any network yet:

| Contract | What it is |
|---|---|
| `CloakRouterV5` | Section 3: vaults read in order (launch v1, launch v2, ecosystem v1, ecosystem v2, Gloam's, `NotListed`), routes of kind V4 or V2 |
| `CloakRouterSettings` | The approved hooks, V2 factories (each with its swap fee) and the hop limit, read by the router |
| `CloakLaunchVault2` | Section 3.3: launches from a list of factories, the list and new launches' caps as settings |
| `CloakEcosystemVault2` | Section 2: a token is listed when its first deposit limit passes the vault's own 3-day timelock |
| `CloakDelayed` | The settings rule (D-16) shared by the settings and launch vault 2: loosening queued for 3 days then applied by anyone, tightening instant, admin moves in two steps |
| `CloakQuoterV5` | Exact-output quotes for v4 routes, read with eth_call (deployed or not) |

Tests: `contracts-gloam/test/CloakRouterV5.t.sol` (unit and fuzz), `CloakRouterV5Invariant.t.sol` (the router holds exactly
what it owes, each asset keeps one home), `contracts-v4/test/CloakRouterV5.t.sol` (the real PoolManager and Cloak's hook,
and a mainnet fork through Montra's real hook: buys, sells, two hops from USDC, a private $CLOAK buy, the quoter against
the router). The SDK's route finder is `packages/sdk/src/core/routerV5.ts`, checked on a mainnet fork by
`e2e-gloam/part22-route-finder.mjs` (retired, `e2e-gloam/RETIRED.md`). The testnet deploy is `e2e-gloam/deploy-router-v5.mjs`, rehearsed on a fork.

**Where the build differs from the design, and why:**
- **One kind of pool per route.** A trade between a V2 token and a v4 token goes through HYPE as two swaps, which the app
  chains. Mixing kinds in one exact-output route needs nested flash-swap callbacks, more code to audit for a rare case.
- **The settings are their own contract.** With them inside, the router was 27.5 KB, over the 24 KB limit. Apart, it
  is 23.6 KB, and a later router can read the same settings.
- **Ecosystem listings are executed by the owner (through its guard), not by anyone.** That's Gloam's own timelock
  (`ChangeTimelock`) unchanged, which only the owner can execute. Router settings and launch vault 2's settings are
  applied by anyone, as designed.
- **The price buffer isn't a contract setting.** It's how much more than the quote the trader signs for (`maxIn`), so
  it's chosen in the app per trade. The router already refuses to spend more than that.
- **The hop limit** is a setting from 1 to 3; 3 is also the router's own ceiling, so a setting can't go past it.
- **A premium launch has its own `CloakConfig`** (copied from v2's), hook and vesting deployer, as every launch factory
  does. Its launch fee and caps match v2's on testnet.
- **`CloakLaunchSwapV4._swapExactOut` is now `virtual`** so router V5 can add the V2 kind. Its logic and the deployed
  V4 contracts are unchanged.

