# Research 03: private limit orders

Status: **research only.** Written Dec 5, 2026. Idea B from note 01.

## First: how limit orders work on DEXes (Bob's question)

Bob's picture is right for most DEXes. **An AMM pool has no limit orders.** A Uniswap pool only swaps at its current price, now. "Limit orders" on AMM DEXes are held **off chain**, and someone else sends the trade when the price is right:

| Kind | Who holds the order | Who executes | Examples |
|---|---|---|---|
| Keeper-triggered | A service or contract | A bot watches the price and sends the swap when it's reached | Jupiter limit orders, most DEX "limit" tabs |
| Signed orders (intents) | An off-chain order book | Takers, solvers or market makers fill the signed order when it suits them | 1inch Limit Order Protocol, UniswapX, CoW Swap |
| On-chain order book | The chain itself | The exchange's matching engine, on chain | Hyperliquid, dYdX |

On chain, the **limit is enforced by the swap's own minimum-out or maximum-in check**. The keeper chooses only *when* to send, and the order can't fill at a worse price than the user signed.

## Why it fits Cloak almost for free

Cloak already does the hard part: **withdrawals in pieces**. The app proves each piece up front, and the keeper sends it later; it "can send or drop a piece, never change it". This works because Gloam's Poseidon tree keeps **every root valid** (`knownRoots`), so a proof made today still verifies next month.

A private limit order is the same thing with a price trigger instead of a time trigger:

1. **The user proves a swap now.** The proof spends a note into the router's swap escrow with exact output and a `maxIn` (that's the limit: "buy 1,000,000 X paying at most 0.5 HYPE"), up to three pools, the output note's commitment and the fee. Everything is bound by the proof (`ExtData`), as for any private swap.
2. **The keeper holds the proof and watches the pool** (`CloakQuoterV5`, `eth_call`). When the quote meets `maxIn`, it sends it. If the price moved back by then, the router reverts and nothing is spent.
3. **Cancel:** spend the note on anything else (a send to yourself). The order's nullifier is then used, so the keeper's copy can never go through. Cancelling costs one private transaction.
4. **Expiry:** the app tells the keeper "drop after T". To make expiry trustless as well, the escrow would need a deadline the proof binds. *Check whether the router escrow's timeout can serve as one.*

**Sells** work the same way ("sell at most N tokens for at least Y HYPE"): exact output with `maxIn` as the token amount. Take-profit and stop-loss are just sells with different triggers. Stop-losses are a trust question: the keeper could delay one, as a CEX could.

## What stays private, and from whom

| | Public chain | Keeper / relay |
|---|---|---|
| Who placed the order | Hidden (relay sends it, wallet never appears) | Hidden (it holds a proof, not an identity; it sees the IP that handed it over) |
| The limit, size, pair | Hidden until filled, then the swap is public as usual | **Seen**, because it must know when to fire |
| Which orders belong together | Hidden | Visible only if one session places several |

Compared with privacycash.fun (note 01): there, "whoever runs the service that fills the orders can read every order", **and** deposits name their maker. In Cloak the keeper sees the order but not the person, and it can't change or steal anything.

## Going further (later, optional)
- **Batch-round limit orders:** put the order in a batch round only if the round's time-weighted price meets the limit. This hides the size too (standard sizes) and crosses against other traders. Needs a batcher change (the limit per order), which is new audited code.
- **Hide the limit from the keeper:** with no hint, the keeper would have to try the order every block. That's possible for a few orders but not at scale. Drand timelock doesn't help, since the keeper needs the limit before the price hits. For most users "the keeper knows an order, not whose" is enough.
- **"Million's" name for it:** Bob recalled another team calling this something like "Z conventions". It isn't found in this repo, Gloam's code (Gloam's vault has an unrelated, disabled "sealed swap" at owner-set rates) or Gloam's research index. *Ask Bob for the link.*

## Gaps to check before building
- One proof spends one note (`docs/specs/TRADE-SPLITS-AND-FEES.md`), so a big order is several proofs that can fill separately. That's acceptable ("partially filled"), but the user interface must say so.
- Keeper state is in memory on a host that sleeps (ROADMAP: G2). Resting orders need state on disk first, or orders are lost on a restart. **Blocker.**
- Order flow at the keeper is valuable (it knows resting limits). Anyone can run a relay, so a user can hand orders to their own keeper.
- Make sure the router's fee and `maxIn` checks behave when the same proof is sent much later. Test against a moved pool and an emptied pool.
