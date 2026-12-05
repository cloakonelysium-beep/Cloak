# $CLOAK

Updated Dec 5, 2026. $CLOAK is live. This page has the token's details as they stand on chain, how it fits into Cloak, and what's next. The figures below were read from Elysium mainnet on Dec 4. The decisions that came before launch are in `docs/MAINNET-DECISIONS.md` (Parts D and E) and in this file's git history.

## The token

| | |
|---|---|
| Name / symbol | Cloak / CLOAK |
| Chain | Elysium mainnet (chain `99901`) |
| Contract | `0x5Ded55d1B995088658fd9Cd7C4df7d7005a8d877` |
| Decimals | 18 |
| Launched | Dec 1, 2026, 11:56:40 UTC (block 14513010), on Montra, started from Cloak's treasury wallet |
| Minted | 1,000,001,010 CLOAK, once, in the launch transaction. Nothing more can be minted |
| Burned | 10,000,100 CLOAK (Dec 3, treasury buyback, through `0x93A79E56efe7e185653C22B6E5966BD2778d48F9` to the zero address) |
| Total supply | 990,000,909.99 |
| Treasury | `0xBB5Df281F605B886C3a4E73ECD6560847719936b` holds 3,500,782.46 CLOAK (bought back, waiting to be burned or sent to the ecosystem reserve) |
| Circulating | 986,500,127.53 (total supply minus the treasury) |
| Allocation | 100% to the pool at launch. No team share, no presale, no private round, no airdrop |
| Holders | 251 addresses with a balance (Dec 4) |

The supply was first planned as 500,000 (Nov 10). The token launched on Montra instead, with Montra's 1,000,001,010 supply.

## The pool

| | |
|---|---|
| Pool | Uniswap v4, CLOAK/HYPE (native HYPE is currency0) |
| Pool id | `0xe7b54685ab653ace76253da797c738405b17768f4642c9a5e91d2ef7bd72e156` |
| PoolManager | `0xe2e105d3f7209a9da11f83ccf3e7398a753823f1` |
| Hook | Montra's, `0x6b1216A40B65c83e9c9e18a562C446697B8cf8EC` |
| Opened | in the launch transaction, with the whole supply in one position whose liquidity can never be removed |
| Activity | about 7,286 swaps and 9,034 HYPE of volume to Dec 4 |

Four other CLOAK pools exist on Elysium. Third parties made them, and none has more than 10 swaps. The Montra pool is the only real market. Bots trading in the opening minutes paid up to 99%, and that fee fell to normal over Montra's anti-snipe window.

## Where it's listed

- **CoinGecko:** requested Dec 4, standard review. What's pending is in `docs/LISTINGS-TODO.md`.
- **DefiLlama:** the scripts are in `defillama/`, not yet submitted.
- **Gloam's main vault:** the next step, Gloam's decision (below).

## Private from the first trade

Through Cloak's Montra page at elysium.oncloak.xyz, anyone can buy, hold and sell $CLOAK from a private balance. Each holding sits at a fresh one-time address, funded from Gloam's vault and sent by Cloak's relay, so the buyer's wallet never appears. The pool shows each trade's size. It doesn't show who made it.

Private swaps of $CLOAK inside the Cloak app itself are next, including USDC to HYPE to $CLOAK in one private swap. Our router already sends any token that isn't in Cloak's own vaults to Gloam's, so once Gloam lists $CLOAK this works without new code.

## The buyback

Of every $100 Cloak earns:
- $40 runs Cloak;
- $60 buys $CLOAK on the market:
  - $45 of it is burned for good;
  - $15 goes to the ecosystem reserve (bug bounties, content contests, community rewards, grants and integrations).

The team is paid from Cloak's revenue, never in $CLOAK.

Cloak's revenue:
- 1.5% of every successful launch raise (in HYPE);
- 20% of every Cloak launch pool's trading fees (the creator gets 80%);
- 0.25% of every private sale out of Cloak's own vaults (in HYPE or USDC);
- half of Gloam's 0.5% on value leaving Gloam's vault through Cloak (private buys, bids and withdrawals), paid by Gloam monthly;
- Cloak's fee on NFT drop sales.

Deposits, private sends and the relay stay free; Cloak pays the gas.

**Now:** the treasury buys and burns by hand and publishes every round. The first burn was 10,000,100 CLOAK on Dec 3.

**Next:** the `CloakBuyback` contract.
- It has no owner. Nothing leaves it except by being burned, and anyone can trigger a burn.
- It buys in small pieces near the average price, at a random time each day, so nobody can trade ahead of it.

## Utility

**Now:**
- the buyback and burn;
- private buying, holding and selling through Montra.

**Planned:**
- **Private governance.** Holders lock $CLOAK in a one-time escrow that votes for them. Longer locks count for more (8 weeks gives 4x). Nobody can tell which holder voted.
- **Premium sealed bids.** Holders of at least 1,000,000 $CLOAK get a 15% boost on bids in Cloak's launches and NFT drops. The boost is capped at 30%, and any change waits 3 days in public.
- **Holder lists for NFT drops**, proved privately.
- **Paying the launch fee in $CLOAK**, which is bought on the market and burned.
- **"Pay with $CLOAK"** in the trade picker, routed through HYPE.

## Not doing, and why

- **Holder fee discounts proved in public.** Proving you hold $CLOAK in public ties your wallet to your private trades, so every holder perk has to be proved privately.
- **Staking for yield.** Paying holders from revenue looks like a security. Burning does the same job (less supply) without the promise.

## Gloam and $CLOAK (Gloam, Nov 10; still the plan)

Gloam's answer on listing $CLOAK in their main vault: **after Cloak's audit, and once $CLOAK has a market, they'll look at listing it, with starting caps through their usual 3-day public timelock.**

What that means for us:
- **$CLOAK now has a market** (the Montra pool above), so we put it forward once the audit is done. If Gloam lists it, $CLOAK lives in Gloam's main vault, where the biggest private crowd is. Every new asset there waits out a public 3-day timelock.
- **No code needed for their vault.** Our router sends any token that isn't in Cloak's own vaults to Gloam's, so once they list it, private trading just works.
- **Don't list it in our ecosystem vault while we wait for Gloam's answer.** Our listings are permanent, and once it's in our vault the router always sends it there.
- **Starting caps will be small** (Gloam starts every asset small, like HYPE at 12 per deposit). Cloak's app already splits deposits, trades and bids to fit any cap, so small caps never limit what a holder can do.
- **The pool must be one our router can trade:** a plain HYPE Uniswap v4 pool with no hook, or a Cloak launch pool. The Montra pool has Montra's hook, so before private swaps in the Cloak app go live, check that the router can trade it, or open a plain CLOAK/HYPE pool for the router.
- **Announcements go out together with Gloam** (their ask).

## The buyback (decided Nov 10)

Copying Gloam (their fees go to a treasury wallet; half buy back $GLOAM; half of that is burned and half kept):
- Cloak's revenue goes to a `CloakBuyback` contract with no owner and fixed splits: 50% to the treasury; 50% buys $CLOAK, of which half is burned and half kept by the treasury.
- Anyone can trigger it, and the keeper does daily. Each buy is small and refuses to run when the price is more than 1% off its 30-minute average, so bots can't skim it.
- It's built once we know where $CLOAK trades. Until then revenue sits in the treasury wallet.

Cloak's revenue, which feeds the buyback (decided Nov 10):
- 1.5% of every successful launch raise (in HYPE);
- 20% of every Cloak launch pool's trading fee (in HYPE and the token);
- **half of Gloam's 0.5%** on everything that leaves Gloam's vault into Cloak's router, batch rounds and bids (every private buy and bid), paid by Gloam monthly;
- **0.25%** of every private sale out of Cloak's own vaults, in HYPE or USDC;
- optionally later, a small fee on bridging in through Relay (off for now).

On a $1,000 private round trip on a launch token, that's about $6.20 for Cloak.

## An experiment: GLOAK, the fully private token

Bob's idea (Nov 10). **GLOAK is an experiment, not $CLOAK and not an ecosystem token.** It doesn't touch $CLOAK's plans or the ecosystem vault's rules.

**Updated Nov 11: the build is in `docs/GLOAK-EXPERIMENT.md`.** It replaces the plan below: withdrawals cost 10% (burned) instead of being blocked, it launches on Cloak through a one-time door, and other privacy protocols can hold it once approved.

- **What it is.** A token that can only ever be held privately. Every unit lives in a vault, withdrawals to outside wallets are blocked, so it can only be bought and sold privately through Cloak. Possibly the world's first completely private token.
- **How it could work.** The token's own transfer rule allows only the vault, Cloak's router and its one-time escrows, and its Uniswap pool. A transfer to any other wallet reverts, so a withdrawal fails, and the way out is selling privately for HYPE.
- **What stays public.** The pool, so the price and each trade's size are visible. Who holds it, and how much, isn't.
- **The risks.** Liquidity and availability: no exchange, wallet app or other protocol can hold it. Some people won't like a token they can't withdraw, so the wording must be very clear before anyone buys.
- **Why as an experiment.** It's contained, so if it struggles nothing else is affected, and if it works it's a first worth announcing (with Gloam).
- **When.** After mainnet is live. It needs its own token contract and a review.

## Still open

1. **When to ask Gloam to list it.** Gloam's answer was after our audit and once it has a market. It has a market now. Hold off on our ecosystem vault until they answer, since our listings are permanent.
2. **The router and Montra's hook.** Can CloakRouterV4 trade the Montra pool, or does $CLOAK need a plain pool for private swaps in the app?
3. **`CloakBuyback`.** Its splits are set by the article above (60% of revenue buys back, three quarters of that is burned). It's built against the Montra pool.
4. **Governance.** The escrow and governor contracts for private voting.
