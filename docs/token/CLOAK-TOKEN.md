# $CLOAK: what it is today

Rewritten Dec 12, 2026 from the chain and the code. The Nov 27 sketch this page used to be is in git history
(`git show 4397341:docs/token/CLOAK-TOKEN.md`). Section 7 lists what changed from that plan. Numbers marked "read Dec 12"
were read from Elysium mainnet at block 22,939,489. Re-read before quoting them.

## 1. In one paragraph

$CLOAK is Cloak's token on Elysium. It launched on Montra on Dec 2, 2026 with 1,000,001,010 tokens and no team share,
presale or mint. 10,000,100 have been burned so far. Like every Montra token it pays its holders HYPE from its own
trading fees. Cloak's revenue is meant to buy $CLOAK and burn most of it through `CloakBuyback`, live on
mainnet since the post-quantum switch (Dec 12). Holders bid 15% higher in Cloak's premium launches and drops, proven privately,
and lock $CLOAK to vote in Cloak's private governor. Locked $CLOAK keeps its holder rewards: it's staking for
governance.

## 2. The token

| | |
|---|---|
| Address | `0x5ded55d1b995088658fd9cd7c4df7d7005a8d877` (Elysium mainnet, 99901) |
| Code | Montra's token, an EIP-1167 clone: ERC-20, `burn`, holder rewards. No mint, no owner, no pause, no blacklist, no transfer tax (`MAINNET-TOKEN.md`) |
| Creator | Cloak's treasury, `0xBB5Df281F605B886C3a4E73ECD6560847719936b` |
| Pool | native HYPE / $CLOAK on Uniswap v4, behind Montra's hook `0x6b12…F8EC`, dynamic fee, pool id `0xe7b5…e156` |
| Team allocation, presale, airdrop | None |

## 3. Supply and burns

| | $CLOAK |
|---|---|
| At launch (Dec 2), on purpose (D-09) | 1,000,001,010 |
| Dust burned before Dec 3 | 0.000000000000001196 |
| Burned by the treasury through `CloakBurner`, Dec 3, 16:55 UTC (tx `0x5bf8554d…9c2b7`), 1% of launch supply | 10,000,100 |
| **Total supply, read Dec 12** | **990,000,909.999999999999998804** |

Where it sits (read Dec 12): about 617.5M in the pool, 9.58M at the treasury, 3.75M privately in Gloam's vault, the
rest in holders' wallets. Nothing is locked or vesting.

`CloakBurner` (`0x93a7…48f9`, no owner) is how anyone burns $CLOAK so it's counted on chain (`BURNER.md`).

## 4. Holder rewards

Montra's token streams HYPE from its own trading fees to every holder, in proportion to what they hold
(`MAINNET-TOKEN.md`). It's built into the token. It isn't paid from Cloak's revenue, and Cloak can't turn it off.

- `eligibleSupply` read Dec 12: about 372.5M. The pool, Montra's hook and the dead address are excluded, by the
  token's code.
- **Locked in the governor:** the governor collects the rewards on what it holds, and pays each lock its share when
  it's released (D-17). Locking to vote costs a holder none of the rewards that holding pays.
- **Held privately in Gloam's vault:** the vault earns the rewards, but it can't pass them to the notes inside it, so
  private holders don't get them. Agreed with Gloam (D-25): that HYPE goes to Cloak's buyback, through Gloam's next
  Elysium vault. So it still buys and burns $CLOAK.

## 5. Cloak's revenue and the buyback

The rule (D-06, D-07): Cloak's revenue goes to `CloakBuyback`, which sends 40% to the treasury and buys $CLOAK with
60% (the fee share of a launch that opened on Ramses goes to the treasury whole, since the buyback can't sell there). Of what it buys, 75% is burned through `CloakBurner` and 25% goes to the treasury. So 45% of what reaches the
buyback becomes burned $CLOAK.

| Setting (mainnet, Bob Dec 11) | Value |
|---|---|
| Most per buy | 0.1 HYPE |
| Most per day | 0.5 HYPE |
| Price check | within 1% of the 30-minute median, at most 0.5% impact |
| When | a random hour each Saturday, by the keeper. Anyone may buy after 2 days with none |

**Every revenue goes to the buyback** (D-06, D-27). Where each one stands:

| Source | Rate | Today on mainnet | Live since the post-quantum switch (Dec 12) |
|---|---|---|---|
| Private sales out of Cloak's vaults | 0.5% (`CloakTradeFee`) | to the treasury | to the buyback, set at deploy |
| Private swaps out of Gloam's vault, $CLOAK included | 0.25% (`CloakBuyFee`) | none | to the buyback, set at deploy |
| Successful launches (premium and Ramses) | 1.5% of the raise | to the treasury | to the buyback, set at deploy (both new launch configs) |
| Launch pool trading | 20% of the pool's 0.3% fee | to the treasury | to the buyback, the same configs |
| NFT drops | their fee | to the treasury | to the buyback, the same configs |
| A move's surplus, the vaults' fees (0% today) | what's left over | | to the buyback, set at deploy |
| Launches still made through today's factory | 1.5% | to the treasury | to the buyback once the owner wallet's 3-day change on today's CloakConfig runs (launch step 8c) |
| Gloam's 0.5% on Cloak's withdrawals | half, monthly | to Cloak's Gloam address, privately | the same: Gloam pays to a private Gloam address, so each month's share is cashed out to the buyback (step 8c). Back pay to Dec 11 confirmed by Gloam (0.132 HYPE, 0.019 USDC, 0.0128 KNTQ) |
| $CLOAK's own Montra creator fees | the creator side of the pool fee | to the treasury, the token's creator | to be pointed at the buyback with Montra's `updateRecipient`, once it's confirmed on a fork that the buyback can receive them without claiming itself. Until then the treasury forwards them |

HYPE reaching the buyback is split 40 / 60 by `split()`, and other tokens are swept and sold for HYPE (`BUYBACK.md`).
$CLOAK sent to it goes to the burner.

The buyback (`0xc860…5dcb`) and the governor (`0xe1b9…7016`) are live on mainnet since the post-quantum switch
(Dec 12), and on testnet.

## 6. What holding $CLOAK gives

| | What it does | Status |
|---|---|---|
| **Premium bids** | A bid account holding 1,000,000 $CLOAK ranks 15% higher and pays the clearing price ÷ 1.15, in premium launches and NFT drops. Proven with a zero-knowledge proof, so the holding isn't shown (`PREMIUM-BIDS.md`) | Live on mainnet (Dec 12) |
| **Governance** | Lock $CLOAK privately to propose and vote. Conviction 0.1x unlocked, up to 6x for 32 weeks. A proposal passes with more than 50% Yes (conviction-weighted) and at least 1% of circulating $CLOAK voting, held for 24 hours. 10,000 $CLOAK to propose (burned), a 500,000 decision deposit, at most 300M locked in all. The owner wallet carries results out (`../GOVERNANCE.md`) | Live on mainnet (Dec 12) |
| **Private holding and trading** | $CLOAK is listed in Gloam's post-quantum vault (10M per deposit, 100M in all) and was in its old vault. It trades privately through Cloak's router | Mainnet |
| **Holder rewards** | Section 4 | Mainnet, from launch |

## 7. What changed from the Nov 27 plan

| The plan said | What happened |
|---|---|
| 1,000,000,000 supply, fixed | 1,000,001,010 on purpose (D-09). 990,000,910 after the Dec 3 burn |
| Montra's holders fee route not used, "no yield" | It's on, as Montra launched it. Locking keeps it (D-17) |
| `CloakMontraSink` claims the creator fees and burns the $CLOAK side | Never built. The treasury is the creator |
| Cloak's first buy: 2% into a public 12-month lock | Not done. No lock exists |
| Weekly holder snapshots with GTD and WL tiers for drops | Replaced by premium bids, proven privately (D-02) |
| A signed off-chain vote from day 7 | Replaced by `CloakGovernor`, private conviction voting on chain |
| Private holding through one-time seats on elysium.oncloak.xyz | Never deployed. $CLOAK is held privately in Gloam's vault instead |
| A plain Cloak pool without a hook in weeks 1 to 4 | Not done. Cloak's router trades Montra's pool |
| 2% fee tier lowered on day 30 | Montra sets the fee dynamically. No change made by Cloak |

## 8. What $CLOAK can't do, and Cloak doesn't do

- No mint, rebase or transfer tax, no owner and no proxy. That's in the token's code, and nobody can change it.
- Cloak doesn't pay its revenue to holders. The holder rewards come from the token's own fees (section 4).
- The buyback has no owner. Its splits are fixed, and only its limits change, through a 3-day public timelock.
- No perk asks a holder to show their wallet. Premium bids use a private proof.
