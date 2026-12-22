# CloakBuyback: specification

Status: **live on mainnet** since the post-quantum switch (`0xc860…5dcb`, Dec 12), at most 0.1 HYPE a buy and 0.5 a day. Also on testnet (`0x6c5d…4b57`).
This page describes the code in this repo, which the next deploy uses. Two parts of it are newer than the contracts live
today: launches that opened on Ramses go to the treasury whole, and the third sell hook.
Code: `contracts-gloam/src/CloakBuyback.sol`. Tests: `contracts-v4/test/CloakBuyback.t.sol` (real Uniswap v4
PoolManager). Decisions: D-06 and D-07 in the decision log (kept privately, with Bob).

## 1. What it does

All of Cloak's revenue goes to `CloakBuyback` first (D-06). It has no owner, and the splits are fixed in the code.

```
          all revenue (HYPE, other tokens, $CLOAK)
                           │
                     CloakBuyback
            ┌──────────────┴──────────────┐
          40%                            60%
        treasury                  buys $CLOAK in its pool
                           ┌──────────────┴──────────────┐
                         75%                            25%
                     CloakBurner                      treasury
                  (burned at once)
```

So of every 100 HYPE of revenue: 40 goes to the treasury as HYPE, 60 buys $CLOAK, 45 HYPE's worth of $CLOAK is burned
and 15 HYPE's worth goes to the treasury as $CLOAK. The treasury is also the ecosystem reserve (D-07).

## 2. Each kind of revenue

| Arrives as | Who acts | What happens |
|---|---|---|
| HYPE | anyone calls `split()` | 40% sent to the treasury, 60% added to `budget` |
| Wrapped HYPE | anyone calls `sweep(whype)` | unwrapped to HYPE, then `split()` as above |
| $CLOAK (its pool's $CLOAK-side fees) | anyone calls `split()` | 100% to `CloakBurner`, burned at once |
| Any other token (USDC, launch tokens' fee share) | anyone calls `sweep(token)` | 40% sent to the treasury, 60% kept in `toSell[token]` |
| A token whose launch opened on Ramses | anyone calls `sweep(token)` | 100% sent to the treasury: this contract sells in Uniswap v4 pools only, so a kept 60% couldn't be sold (`onRamses(token)` reads it from the Ramses seeder) |
| | the keeper calls `sellToken(pool, amount, minHypeOut)` | sold for HYPE in a native HYPE / token pool, and the HYPE joins `budget` (it was already split, so it isn't split again) |

## 3. Buying

The keeper calls `buy()` once a day at a random time, so nobody can trade ahead of a schedule or pick the moment of a
buy to trade around it. If no buy has happened for 2 days (`OPEN_AFTER`, counted from the deploy or the last buy),
anyone may call it, so the engine never stops because the keeper did. Each call spends one piece of the budget:

`piece = min(budget, maxPerBuy, maxPerDay − spent today, maxImpactBps × HYPE in the pool's current range)`

and refuses unless:

1. at least `minGap` has passed since the last buy;
2. at least `minObs` price samples were recorded in the last `window`;
3. the pool's price now is within `maxDeviationBps` of the median of those samples;
4. the swap returns at least the median's price for the piece, less `maxSlippageBps`.

Then 75% of the $CLOAK bought goes to `CloakBurner` and is burned in the same transaction, and 25% goes to the
treasury.

**Samples.** `observe()` records the pool's price, at most once per `obsGap`. Anyone may call it; the keeper does every
`obsGap`. The buy uses the **median**, so one sample pushed off by a flash trade can't move it (tested). To move the
median, someone has to skew more than half the window's samples. Each one can be skewed inside a single transaction
(push the price, call `observe()`, push it back), paying the pool's fee each way, so it takes several paid trades, not
one. The buy also needs the price at that moment within `maxDeviationBps` of the median, and the per-buy, per-day and
slippage limits cap what a skewed median could cost the buyback.

`nextBuy()` shows the piece and the least $CLOAK the next buy would accept, or zero if it can't run now.

**Selling fee tokens.** The keeper does it inside its weekly round, at the round's hidden hour, before it buys
(`services/keeper/sellTokens.mjs`). It goes over the network's listed assets and every launch's token, and holds itself to
the buys' limits: the pool's price must be within `maxDeviationBps` of the median of its own samples, a piece is at most
`maxImpactBps` of the HYPE in range, it must bring the median's price less `maxSlippageBps`, and each token sells one piece
per `minGap`. Amounts worth under 0.002 HYPE wait.

## 4. What nobody can do

Not Cloak, not the treasury, not the keeper:

- take the budget, the tokens waiting to be sold, or the $CLOAK it buys anywhere except the splits above;
- change the splits (40 / 60 and 75 / 25), the pool, the burner, the treasury or any limit;
- sell $CLOAK, or sell a token into anything but HYPE that comes back to the contract.

The keeper is the only one who buys, unless it has stopped for 2 days. The treasury can do one thing: name the keeper (`setKeeper`), or name none. The keeper can do one thing: sell swept
tokens for HYPE, in a pool with no hook or one of three hooks fixed at deploy, with a price floor it picks. The worst a
bad keeper can do is sell those tokens at a poor price. It can't send them anywhere.

Changing anything else means deploying a new `CloakBuyback` and pointing the fee recipients at it, through Cloak's
3-day public timelock (and a holder vote once governance binds).

## 5. Settings

Fixed at deploy. The testnet values are for the test pool; mainnet's are proposed and confirmed on its deploy.

| Setting | Testnet | Mainnet | Why |
|---|---|---|---|
| Pool | native HYPE / test $CLOAK, 0.3%, tick spacing 60, no hook | $CLOAK's Montra pool (Montra's hook) | one pool, where the liquidity is |
| `maxPerBuy` | 0.1 HYPE | set from the pool's depth at launch | small pieces |
| `maxPerDay` | 0.5 HYPE | set at launch | caps a day's exposure |
| `minGap` | 1 hour | 1 hour | pieces spread out |
| `maxImpactBps` | 50 (0.5% of in-range HYPE) | 50 | a buy barely moves the price |
| `maxDeviationBps` | 100 (1%) | 100 | the decided "within 1% of the 30-minute average", as a median |
| `maxSlippageBps` | 150 | 300 (Montra's fee is 2%, then 1.1%) | covers the pool fee and the piece's impact |
| `obsGap` / `window` / `minObs` | 5 min / 30 min / 4 | the same | the 30-minute reference |
| Sell hooks | Cloak's launch hook | Cloak's launch hook, Montra's hook, the Ramses factory's backup hook | where launch-token fees trade |
| Ramses seeder | none | the Ramses factory's | says which launches opened on Ramses |
| Wrapped HYPE | the test WHYPE | Ramses' WHYPE | unwrapped if any is ever sent here |

## 6. Limits

- **No gas refund to the caller.** The tokenomics sketch had one; v1 leaves it out. The keeper pays its own gas from
  the treasury.
- **Daily limits are in HYPE, not in pool depth.** `maxImpactBps` scales each piece with depth, but `maxPerDay` is a
  fixed number. If $CLOAK's pool grows a lot, a new buyback with a higher limit is deployed through the timelock.
- **Tokens with no HYPE pool** stay in `toSell` until one exists; their 40% has already gone to the treasury.
- **The median isn't a time-weighted average.** It's sampled every 5 minutes. See section 3 for why that's enough here.
- **Not audited.** Like every new $CLOAK contract, it's in the outside audit's next scope before it holds large amounts.

## 7. Events, for the token page

`Split(hype, toTreasury, toBudget)`, `Swept(token, amount, toTreasury, toSell)`, `Sold(token, amountIn, hypeOut)`,
`Bought(caller, hypeIn, cloakOut, toBurner, toTreasury)`, `CloakRevenueBurned(amount)`, `Observed(at, sqrtPriceX96)`,
`KeeperSet(keeper)`. The running totals (`hypeIn`, `hypeToTreasury`, `hypeSpent`, `cloakBought`, `cloakToBurner`,
`cloakToTreasury`) are public, and `CloakBurner` keeps its own (`burnedFromSupply`, `sentToDead`, `rounds`).

## 8. Tests

`contracts-v4/test/CloakBuyback.t.sol`, on the real Uniswap v4 PoolManager with a plain HYPE / $CLOAK pool (the testnet
setup): the 40 / 60 split, $CLOAK revenue burned, tokens swept and sold by the keeper only, the sell floor, refused
pools, wrapped HYPE, the keeper rule, the 75 / 25 buy with a real burn, samples and the window, the gap and the daily
limit, the depth limit, a moved price refused, a poisoned sample that doesn't move the median, the callback guard, bad
settings, only the keeper buys until it has stopped for 2 days, and a fuzz run checking the books against the balances after random revenue and buys.
