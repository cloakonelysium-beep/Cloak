# Cloak's rules

Every rule Cloak runs on, with its number, where it is enforced, and who can change it. Cloak v2 is live on Elysium
mainnet (chain `99901`). The numbers below were read on Elysium testnet (chain `99801`) on Nov 9, 2026, from Cloak v2's
contracts, its `CloakConfig` and Gloam's vault. Mainnet uses the same rules, except where a row says otherwise: setup
ended at deploy, and the withdrawal fee on Cloak's vaults is 0%. Mainnet's exact values are in
`deployments/elysium-mainnet-*.json`.

**Where a rule lives matters:**
- **Contract (fixed):** written into the code. Nobody can change it, us included. Only a new contract could, added next
  to the old one.
- **Config:** read from `CloakConfig`. The owner can change it, within hard ceilings set in the code (see governance).
- **Keeper:** how the hosted keeper and relayer behave. Anyone can run their own with other settings.
- **App:** what the site and SDK do by default. Anyone can build a client that does otherwise, but the contracts still
  hold them to the rules above.

---


> **Names.** These rules name the contracts from before the post-quantum switch. The baseline (mainnet since Dec 12,
> testnet since Dec 11) keeps every rule and renames the escrows: `CloakGloamBids` becomes
> `CloakBids`, `CloakLaunchSwapV4` and `CloakRouterV4` become `CloakRouter`, `CloakGloamBatcherV4` becomes `CloakBatcher`,
> `CloakGloamReceive` becomes `CloakReceive`, and every vault checks Gloam's post-quantum proofs. Addresses: `deployments/elysium-mainnet.json`.

## Governance: who can change what

| Rule | Value | Where |
|---|---|---|
| Moving user funds | **Impossible.** No function in any Cloak contract moves user money. Notes leave a vault only with their owner's proof; auction money goes only to bidders, the creator and the fee recipient | Contract (fixed) |
| Setup mode | **Ended at deploy** on mainnet, and on testnet since the Nov 12 redeploy. While it was on, the owner (one wallet today) set rules directly and instantly | Config |
| Ending setup | `endSetup()`, one way, can never be turned back on. Done at deploy on mainnet. Ownership is one wallet today, moving to a multisig later | Config |
| After setup: tightening a rule | Instant (lower a fee, lower a cap, close deposits, remove a launch factory) | Config |
| After setup: loosening a rule | Queued on-chain, waits **3 days** in public, then must be executed within the next **14 days** or it lapses. Covers raising fees or caps, a new verifier, a new fee recipient, a new launch factory, approving an asset, registering a router. The trade fee, premium bid settings, OTC token list and fees, and governance rules follow the same wait and lapse | Config |
| Fee ceilings | Withdrawal fee at most **1%**, launch fee at most **3%**, whatever the owner sets | Contract (fixed) |
| Ownership | Moves in two steps (transfer, then accept) | Contract (fixed) |
| Vaults | Gloam's vault and `CloakLaunchVault` (Gloam's vault code plus `admitLaunch`). Exits never close, even when paused | Contract (fixed) |
| Upgrades | New escrows are added **next to** the old ones. Old ones keep working, balances never move | Contract (fixed) |

## Launches (sealed-bid auctions)

| Rule | Value | Where |
|---|---|---|
| Price levels | 1 to **256** ticks. Price at tick *t* = `minPrice + t × tickSize` | Contract (fixed) |
| A bid on-chain | A hash plus a drand-timelock ciphertext. The chain can't read price or size until bidding closes | Contract (fixed) |
| Deposit buckets | The app rounds every deposit up to 1, 2 or 5 × 10ⁿ, so it only shows the order of magnitude | App |
| Opening bids | Anyone with the bid's preimage can reveal it, only during the reveal window. A reveal can't change a bid | Contract (fixed) |
| Timelock round | Must open after bidding closes and at least **30 s** before the reveal window ends | Contract (fixed) |
| A valid bid | Its deposit must cover price × quantity at its tick. One that doesn't fails to reveal and counts as unrevealed | Contract (fixed) |
| Unrevealed bids | Lose the creator's penalty, at least **20%** (10% on factories before the mainnet one) and at most **50%** of the deposit, **burned**. No penalty if the launch fails | Contract (fixed) |
| Clearing price | Walk from the highest tick down until demand covers the sale. Every winner pays that one price; the clearing tick fills pro rata; lower bids get everything back. If demand never covers the sale, everyone fills at the lowest revealed tick, so one bid at the minimum price sets the price for everyone (standard for uniform-price sales). Creators: set a minimum you are happy to sell at | Contract (fixed) |
| Minimum raise | Optional: Cloak requires none (floor **0**). A creator may set one; if the raise is under it, the launch fails: no pool, no fee, every deposit back in full. Shown to bidders before they bid | Contract, floor in Config |
| Pool's share of the raise | At least Cloak's floor (**50%**), and the pool reserve must cover that share of a sold-out sale, so the pool always gets its full share | Contract, floor in Config |
| The floors | `CloakConfig.launchFloors`, read once when a launch is created. Raising them is instant (`raiseLaunchFloors`); lowering waits 3 days in public | Config |
| A failed launch | When no bid was revealed, or the raise is under the launch's minimum, or (Ramses launches) when no pool can open 3 days after the reveals. Every deposit is refunded in full (no penalty) and every token goes back to the creator | Contract (fixed) |
| Launch fee | **1.5%** of a successful raise, fixed when the launch is created. Nothing if it fails | Config (ceiling 3%) |
| Bid caps (beta) | **100 HYPE** per bid, **10,000 HYPE** per launch, fixed when the launch is created | Config |
| Creator share | At most **20%** of the sale, the tokens its pool uses when it sells out, and the share itself (a bigger pool reserve doesn't raise it, since what the pool can't use is burned). Always vests linearly over at least **30 days** from the end of the reveal window. If the sale doesn't sell out, unsold tokens are burned and the same share is a larger part of what is left; the launch page tells bidders so | Contract (fixed) |
| Bidding time | At most **30 days** from creation, since bids can't be taken back before it ends | Contract (fixed) |
| Token | Fixed supply minted once, 18 decimals, no owner, no mint, no tax, no blacklist | Contract (fixed) |
| Unsold tokens | Burned to `0x…dEaD`, with any LP reserve the pool didn't use | Contract (fixed) |
| Getting paid | Pull-based: the creator's proceeds and the fee are withdrawn separately, so a recipient that can't take HYPE can't block anyone. A refund a bidder's address can't take is held for them to withdraw to any address | Contract (fixed) |
| Private bids | Bids paid from a private balance go through `CloakGloamBids`. Winnings come back into the launch vault once the launch is admitted | Contract (fixed) |
| Claims | Bidders claim tokens and refunds, and creators withdraw their raise (`withdrawProceeds`), **whenever they like**. Nothing expires. Anyone can push a claim or the raise to its owner, but the keeper doesn't (`PUSH_CLAIMS=1` turns that back on). The app's bell lists what's waiting | Keeper |
| Presets in the app | Quick (15 min of bidding), Standard (6 hours), Extended (24 hours); every setting can also be set by hand | App |


## The launch's market (Uniswap v4)

| Rule | Value | Where |
|---|---|---|
| Which pool | A Uniswap v4 pool, native HYPE / token, on Uniswap's PoolManager (mainnet `0xe2e1…23f1`, testnet `0x5102…2e68`), with `CloakV4Hook` | Contract (fixed per factory) |
| Liquidity | The creator's share of the net raise (`lpBps`) plus matching tokens, at the clearing price | Contract (fixed) |
| Opening price | **Exactly the clearing price**, so there is no first-block arbitrage | Contract (fixed) |

## Private balances (Gloam's vault and the launch vault)

| Rule | Value | Where |
|---|---|---|
| Proofs | Gloam's circuits and final keys, made on your device. Cloak never changes them | Contract (fixed) |
| Withdrawal fee | **0%** on Cloak's launch and ecosystem vaults on mainnet (testnet: 0.5%). Cloak's fee is the trade fee below | Vault owner |
| Trade fee | Taken by the router on every private swap, once, never both. **Sales out of Cloak's vaults** (launch and outside tokens) into Gloam's pay **0.5%** of what they bring, in HYPE or USDC (`CloakTradeFee`, also read by batch rounds). **Swaps out of Gloam's vault** (HYPE, USDC, $CLOAK and the rest) pay **0.25%**: of the HYPE they bring when they end in HYPE, else of what goes in (`CloakBuyFee`, the same contract a second time). Swaps inside Cloak's vaults, batch buys, sends, cash outs and refunds pay none. Both go to `CloakBuyback`. The owner lowers each at once; raising one or moving where it goes waits **3 days** and lapses if not applied within **14 days** after; never above **1%** each (Bob, Dec 23) | Contract (owner-changeable) |
| Gloam's vault (mainnet) | Run by Gloam. On Nov 13: HYPE **12** per deposit and **600** in total, USDC **500** and **25,000**, KNTQ **1,400** and **70,000**. The app splits bigger amounts into parts. Testnet uses Cloak's own copy of Gloam's vault | Gloam |
| Launch vault | Cloak launch tokens only on mainnet (HYPE lives in Gloam's vault). Each launch token is admitted once its launch settles, with fixed caps | Vault owner |
| Who controls it | Gloam's `VaultOwnerGuard`. The launch pauser can only stop admissions, never touch funds | Contract (fixed) |
| Graduation | Removed for the beta (each asset has one home). It comes back after the beta, for a token Gloam lists, so its holders can move their private balances across privately | Roadmap |

## Private swaps and batch rounds

| Rule | Value | Where |
|---|---|---|
| Instant swaps | `CloakLaunchSwapV4` swaps on the launch's v4 pool. The proof binds the pool, the minimum out and your output note | Contract (fixed) |
| Batch rounds | `CloakGloamBatcherV4`: **60 s** rounds, standard sizes (1, 2 or 5 × 10ⁿ), buys and sells crossed at the round's time-weighted price, only the net hits the pool | Contract (fixed) |
| Batch price guard | A round won't settle if its average price is more than **2%** off the price from before its first order | Contract (fixed) |
| Batch reference price | The relay refreshes it when a market has moved more than **1%** away from it, checked once a minute, at most 60 times an hour | Keeper |
| Batch refunds | A round that can't settle is refundable after **10 minutes** | Contract (fixed) |

## The ecosystem vault (outside tokens, KNTQ first)

| Rule | Value | Where |
|---|---|---|
| Who holds what | Gloam's vault: HYPE and USDC. The launch vault: Cloak launch tokens. The ecosystem vault: listed outside tokens. The router picks the vault from the asset; nobody can point a swap elsewhere | Contract (fixed) |
| Who lists a token | Only the approver, Cloak's owner wallet, at once. The token comes from a launchpad whose code Cloak vetted (an approved checker confirms the launchpad made it), or is vetted on its own (KNTQ). The owner picks tokens by market cap and importance | Contract (fixed) |
| The market | A plain native-HYPE Uniswap v4 pool with no hook, so the router can trade it | Contract (fixed) |
| Liquidity | At least **250 HYPE** in the pool's current range to start. The owner moves it any time (`setMarketRules`), never below a floor of **100 HYPE** fixed at deploy | Contract (owner-adjustable above the floor) |
| Market cap | At least **50,000 HYPE** to start: the token's supply on Elysium at the pool's price. The owner moves it any time, never below a floor of **10,000 HYPE** fixed at deploy | Contract (owner-adjustable above the floor) |
| Caps | At most **0.1%** of the supply per deposit and **1%** in total (mainnet config) | Contract (fixed at deploy) |
| Stopping one | The pauser pauses listings or removes a launchpad (its listed tokens stay); the owner lowers or zeroes a listed token's caps at once. Withdrawals never close | Contract (fixed) |

## Keeper and relay (hosted, replaceable)

| Rule | Value | Where |
|---|---|---|
| What it does | Reveals bids once the drand round passes, settles launches, admits them to the launch vault, settles batch rounds, collects the launch fee and OTC fees, relays private actions | Keeper |
| What it can't do | Change, steal or redirect anything: every field is bound by the proof. It can delay or refuse, and it sees your IP | Contract (fixed) |
| Relay budget | Follows Gloam's relay rules (per-sender shares, an exit share, a revert cap), paid by Cloak from fee income | Keeper |
| Rate limit | **20** relay requests per IP per minute | Keeper |
| Running your own | `node services/keeper/index.mjs`, every setting in `render.yaml` | Keeper |

## Read them yourself

Mainnet addresses (every one is in `deployments/elysium-mainnet.json` and the SDK's `deploymentFor(99901)`):
- Launch fee, bid caps, launch floors and setup mode: `CloakConfig` (premium launches) `0xb720…a0e9` (`launchFeeBps`,
  `auctionLimit`, `launchFloors`, `setupMode`).
- Every launch's own terms, including its minimum raise: `CloakAuction.params()`, shown on its page under "Terms and maths".
- Vault fees and caps: `withdrawFeeBps()` and the asset limits on Gloam's vault `0x10c4…87e1`, the launch vault
  `0xb26a…ef30` and the ecosystem vault `0x0d5e…8261`.
- The trade fees: `CloakTradeFee` `0xba1c…e020` (sales) and `CloakBuyFee` `0xcc3b…3dc5` (swaps out of Gloam's vault).
- Batch settings: `CloakBatcher` `0xa0e2…8a8f` (`roundSecs`, `maxSlippageBps`, `refundAfter`).
