# $CLOAK on mainnet: what the chain says

> **Re-read Dec 12, 2026 (block 22,939,489):** total supply 990,000,909.999999999999998804 after the treasury's
> 10,000,100 burn on Dec 3 (`BURNER.md`). The pool holds about 617.5M, so `eligibleSupply` is about 372.5M (not
> the 777.9M below). The treasury holds 9.58M, Gloam's old vault 3.75M. The token holds 3.65 HYPE of rewards
> waiting. Everything else below is as first read.

Read from Elysium mainnet (chain 99901) on Dec 2, 2026, around 09:50 UTC, with read-only calls and simulations (no
transaction sent). The token's source isn't published (the explorer's API sits behind a bot check), so function names
come from their selectors, and behaviour from simulating calls against live state. Re-read before relying on a number.

## The token

| | Value |
|---|---|
| Address | `0x5ded55d1b995088658fd9cd7c4df7d7005a8d877` |
| Page | https://montramarkets.xyz/token/0x5ded55d1b995088658fd9cd7c4df7d7005a8d877 |
| Name, symbol, decimals | Cloak, CLOAK, 18 |
| Description | "Cloak is the primal privacy protocol on Elysium. Private sealed bid auctions that bots can't snipe and private trades that can't be traced" |
| Code | an EIP-1167 clone of Montra's token, implementation `0x10b0292fb853966d3039d80bbef98b1a9507f55f`, factory `0x38d3ef3a06d18fa3286fb5deafe611be725fcd15` |
| Creator and deployer | `0xBB5Df281F605B886C3a4E73ECD6560847719936b` (Cloak's mainnet treasury) |
| Supply | 1,000,001,010 at launch, on purpose (D-09): the ASCII codes of "cloak" add up to 522, which is 1000001010 in binary. It read 1,000,001,009.999999999999998804 (1,196 wei less, so a dust burn has happened) |

**What the code has:** `burn(uint256)` (lowers the supply, so `CloakBurner` burns for real), ERC-20, metadata
(`description`, `logo`, `socials`, `tokenURI`, `contractURI`), and holder rewards (below).
**What it doesn't have:** no `mint`, no `owner`, no `pause`, no blacklist. Nobody can make more or freeze anyone.

## Its pool

| | Value |
|---|---|
| Pair | native HYPE / $CLOAK, Uniswap v4 PoolManager `0xE2e105d3F7209A9DA11f83cCf3E7398a753823F1` |
| Hook | Montra's `0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC` |
| Fee | dynamic (`0x800000`), set by the hook |
| Tick spacing | 200 |
| Pool id | `0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156` |
| $CLOAK in the pool | about 222,143,557 |

This is the pool `CloakBuyback` buys in on mainnet and `CloakRouterV4Montra` routes private swaps through.

## Holder rewards: on

`CLOAK-TOKEN.md` said Montra's holders fee route wasn't going to be used. **On chain it's on.**

- The token holds HYPE from trading fees (2.59 HYPE when read). Anyone may call `distribute()`, which streams it to
  holders over one hour (`rewardRate`, `periodFinish`, `rewardIndex`). About 0.1 HYPE an hour was streaming when read.
- Shares are counted over `eligibleSupply`, about 777,857,452 $CLOAK. `isExcluded` is fixed in the code: Uniswap's
  PoolManager (the pool's 222M), Montra's hook and the dead address are excluded. Nothing else can be.
- A holder claims its own (`claimRewards()`, or `claimRewards(to)` to send them elsewhere). Anyone may push rewards to
  a list of holders (selector `0xf6ceefa2`, an `address[]`) and keeps 0.25% as a tip. Pushing to a stranger's address
  with `claimRewards(address)` does nothing.
- Two counters read about 45.56 and 42.97 HYPE: most likely distributed and claimed so far (names not confirmed).

### What it means for Cloak

| Holder | Earns | What happens to it |
|---|---|---|
| The treasury (25% of each buyback buy) | yes | the treasury claims it (it's a normal wallet) |
| `CloakGovernor` (locked votes and deposits, for weeks) | yes | **fixed (D-17, replacing D-10):** the governor takes the HYPE and pays each lock its share (amount times time held) with its $CLOAK at release or exit. Every lock is its own one-time account, so nobody learns who earned what |
| `CloakBuyback` | almost nothing: it never holds $CLOAK between transactions | pushed HYPE counts as revenue |
| `CloakBurner` | almost nothing: the governor and the buyback burn at once | it can't take HYPE, so a push to it fails |
| **Gloam's vault (everyone's private $CLOAK)** | **yes** | **open question.** The vault can't pass rewards to the notes inside it, and anyone can push HYPE to it. Private holders give up the rewards that public holders get. Needs a decision with Gloam (see below) |

## Open question for Bob (and Gloam)

Private $CLOAK in Gloam's vault earns holder rewards that its owners can't get. That makes holding privately cost
something. Options:

1. **Accept it and say so.** Private holders trade the rewards for privacy. The HYPE lands in Gloam's vault, where
   Gloam's guard can sweep it.
2. **Ask Gloam to send that HYPE to `CloakBuyback`.** Private holders still don't get it, but it buys and burns $CLOAK.
3. **Ask Montra to exclude Gloam's vault** in a later token version. Not possible for this token: the list is fixed.

## Open questions: the buyback (D-24)

**Built (Dec 4):** the keeper's Saturday round, `services/keeper/buyback.mjs`. The hour is drawn each week from a
secret derived from the keeper's key (HMAC of the Saturday's day number), between 1:00 and the latest hour that leaves
room for the day's buys, and never published (the keeper's `/status` says "Saturday"). From 30 minutes before, it
records just enough price samples; at the hour it calls `split()`, then starts only if the budget is at least
`BUYBACK_MIN_BUDGET` HYPE (default one full buy); else the budget waits a week. It then buys whenever the contract
allows, an hour apart, until the day's cap, the budget or midnight. Tested on a fork of testnet against the live
`CloakBuyback` as its keeper (`e2e-gloam/part26-buyback-saturday.mjs`): a Friday does nothing, a Saturday under the
minimum is skipped, the next one samples only in the window, buys only from the hour, 11 buys an hour apart, nothing on
Sunday. On testnet it runs once the Render keeper's key is the buyback's keeper (the main wallet names it with
`setKeeper`, today it is the main wallet itself).

Weekly buys on Saturday are agreed. Notes for later, none blocking:

1. **A known day invites trading around it.** If everyone knows the buy happens on Saturday, traders can buy on Friday
   and sell into the buy. The 30-minute median and the 1% band stop a price pushed in the minutes before, not a day of
   positioning. Proposed: a random hour on Saturday, chosen by the keeper and not published in advance. The pieces stay
   small, so the effect is small either way.
2. **The limits must fit a week's revenue.** Today's contract caps one buy and one day. A week of revenue may not fit
   one Saturday; what doesn't waits for the next. Under D-16 the mainnet buyback gets these limits as timelocked
   settings, so they can be raised without a redeploy.
3. **Who pays the keeper's gas.** The keeper pays its own gas (no refund in v1). About 10 transactions a week.
4. **If the keeper misses a Saturday,** anyone can call `buy()` after 2 days without a buy, so nothing stalls.
   **Pushback (Dec 4):** with a weekly round, that fallback opens every week. From Monday, two days after Saturday's
   last buy, anyone can call `buy()` at a moment they choose, which undoes the hidden hour of point 1. The per-buy,
   per-day, median and slippage limits still bound it, so it is a nuisance, not a loss. The fix belongs in the mainnet
   buyback (it is redeployed anyway for D-16): the fallback after about 8 days (one missed Saturday), and the minimum
   budget checked by the contract as a timelocked setting. Until then the minimum is the keeper's setting
   (`BUYBACK_MIN_BUDGET`), since the deployed contract can't hold one.
5. **Private holders and fees.** Same question as above: whether private $CLOAK holders should share in revenue (or
   the holder rewards) is open with Gloam (D-14).

