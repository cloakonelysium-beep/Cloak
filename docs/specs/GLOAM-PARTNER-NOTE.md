# Note to Gloam: counting Cloak's activity for the fee share

From Cloak, Dec 2026.

## The short version

We agreed that Gloam shares half of its vault fee on activity that comes through Cloak. Your partner program can't
see most of that activity yet, so nothing has been counted or paid since Cloak went live. We propose a simple rule
anyone can check on chain, a monthly report from us, and two changes on our side that make it automatic over time.

## Why your dashboard doesn't see Cloak today

- Cloak sends its users' withdrawals through **its own relay** (our keeper), not yours, so no API key is attached.
- Cloak's users stay in Cloak, so **link codes** don't apply.
- **On-chain matching** looks for withdrawals paid to a partner's own addresses. Cloak's withdrawals pay the user's
  address, and its swaps, batch rounds and sealed bids pay one-time escrow addresses. Your own docs say swaps can't
  be matched this way.

So today Cloak looks like zero on your side, though its activity is all on chain.

## What we propose

**1. One counting rule, settled monthly.**

> A withdrawal from Gloam's Elysium vault is Cloak's when its transaction was sent by Cloak's keeper, or called one of
> Cloak's contracts. Gloam pays Cloak half of the vault fee on each.

- Cloak's keeper and contracts are public, listed in our repository's `deployments/` folder, and we tell you before
  any new one goes live.
- The fee is your vault's own `WithdrawFee` figure for each withdrawal, in the asset it was taken in. Nothing is
  estimated.
- On the 1st of each month we send a CSV for the month before: every transaction, its amount, your fee and our half,
  and the script that made it, so you can rerun it yourselves on any RPC. Nothing about users is needed.
- **Back pay:** the same report from Cloak's launch on mainnet (block 6,038,202) to the first monthly report. A first
  read of HYPE alone shows about 52.8 HYPE withdrawn through Cloak so far. $CLOAK, USDC and KNTQ come on top. The
  exact figures will be in the report.

**2. Cloak's plain withdrawals through your relay, with our partner key.**

Once we are on your post-quantum vault (tested on testnet first), our keeper sends plain withdrawals through
`/api/v1/relay` with Cloak's key, so they show on your dashboard by themselves, beside the monthly report. If your
relay refuses one, our keeper sends it as today.

**3. Deposits reported.**

We report deposits made in Cloak to `/api/v1/deposits`, so you see the money Cloak brings into your vault. No fee is
involved.

## What we need from you

1. Your agreement to the rule and the monthly report as the record for the fee share.
2. How you'd like to pay: monthly, in each asset, to Cloak's Gloam address on Elysium?
3. Back pay from Cloak's launch on the same rule.
4. Approval of our partner account and the name "Cloak" (we're signing up now).
5. Whether your relay can accept Cloak's routers once we redeploy them on your post-quantum vault, so swaps show on
   your dashboard too.

Thanks. Questions to Bob.
