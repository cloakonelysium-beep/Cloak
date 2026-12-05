# Research 06: conclusions from the Dec 5 review (Bob)

Status: **research only, nothing built.** Written Dec 5, 2026, after Bob read notes 00–05. This page records what was decided and answers his questions. The longer reasoning stays in the earlier notes.

## Decisions

| Topic | Decision | Priority |
|---|---|---|
| Private limit orders | **Look at this first.** Research and design next (this page and note 03) | 1 |
| Shield-and-buy (one click: HYPE in a normal wallet → token in the private balance) | **Wanted**, after limit orders (note 04) | 2 |
| Post-quantum | Write a public explainer (note 07); act on the "now" items in note 05 | 1 (communication) |
| A creator's earnings into a private balance | **Roadmap only.** A creator raising money should be transparent for now. When it's done, it's done **through a seat**, probably a long-lived or permanent creator seat, not a one-time address | Later |
| privacycash.fun | **No technology to take.** Its ideas pointed us to limit orders and shield-and-buy, which Cloak would build its own way | Closed |

**Roadmap line to add** (in `docs/ROADMAP.md` → "Later", on `continuous-innovation`/`ramses`, where that file lives):

> Private creators: launch from a long-lived creator seat, so the raise, the fees and the vested tokens go to the seat and on into the private balance, not to the creator's wallet. Kept public for now on purpose: raises should be transparent (Bob, Dec 5). Research: `docs/research/02-PRIVATE-CREATOR-EARNINGS.md`.

## Limit orders: Bob's questions answered

### How does Bybit (any CEX) do it?
No keeper per order. The exchange runs an **order book and a matching engine** (one program, off chain, on its own servers).
- A **limit order** rests in the book. When someone else's order crosses it, the engine matches the two at once. Nothing has to "watch the price"; the order *is* the price.
- A **stop or conditional order** ("if the price hits X, place this") is held by the exchange's **trigger engine**, which watches the mark price and puts the order in the book when X is hit. That trigger engine is, in effect, a keeper, and the exchange runs it for every user.
- You trust the exchange completely: it sees every order, it could trade ahead of you, and it holds your money.

### How is it done on chain?
It depends on the venue:

| Venue | Limit orders | Who executes |
|---|---|---|
| On-chain order book (Hyperliquid, dYdX) | The order sits in the chain's own book | The chain's matching engine; no keeper |
| AMM (Uniswap, Montra, Cloak's pools) | **The pool has none.** It only swaps at the current price, now | Someone has to send the swap when the price arrives: a keeper or bot (Jupiter), solvers or takers filling a signed order or "intent" (1inch, UniswapX, CoW), or a condition network (Nillion Covenants, below) |

Bob's picture, "an intent put on chain that executes when the price is reached", is right. Something still has to **send** that transaction at the right moment, because a blockchain never acts by itself; every transaction is sent by someone.
- **Not one keeper per order.** One keeper (or an open network of them, paid a small fee per fill) watches all orders.
- The **limit itself is enforced on chain**: the swap's minimum-out or maximum-in check means the order can never fill at a worse price than signed. The keeper only chooses *when*.

### Then why are people afraid of someone trading before them?
Because the price limit protects the **floor, not the upside**, and because orders are usually **visible**:
1. **Trading ahead at your limit.** If your order says "buy at most 0.5", whoever sees it (the keeper, a searcher in the public mempool, the sequencer) can buy first, push the price up to exactly 0.5, let your order fill there, and sell back to you. You never get worse than your limit, but you never get better, and they take the difference. That's the sandwich or "front-run".
2. **Hunting resting orders.** Public limit and stop orders show where liquidity and stops sit. Big players push the price into stop levels on purpose to trigger them, then trade against the forced sellers.
3. **The keeper itself.** It knows exactly when it will fire, so a dishonest keeper can trade first. It can also delay a fill, or skip one.

**This is why *private* limit orders matter.** If nobody can see the order before it fires, nobody can position against it. If nobody knows *whose* order it is, nobody can target a person.

## Nillion Covenants (what Bob saw)
- **What:** "an encrypted instruction that decrypts itself when a condition is met" (Nillion), for example "If ETH < $2,000, sell 0.5 ETH". It's live on Ethereum mainnet since Sep 28, 2026 (the "Dusk" phase, on "Blacklight L1"); `TriggerMarket` is `0xe04A…5744` per their docs, not checked on chain.
- **How:**
  - The instruction is split with **Shamir secret sharing** (any k of m shares rebuild it).
  - Each share is encrypted to one node with **identity-based encryption on BLS12-381**. That's the same family as the drand timelock Cloak already uses for sealed bids.
  - The sealed pieces are posted to a contract with an escrow for the nodes' fees.
  - Each node runs its own price feed (ETH, BTC, USDC and SOL only today). When the condition holds, it posts its share. Anyone with k shares rebuilds the instruction, and an optional settlement hook acts on it in the same transaction.
- **What it hides:** the instruction (and optionally the condition) until it fires. **Public:** that a trigger exists, its committee, its escrow, and when shares arrive. After firing, everything is public forever.
- **Trust:** any k nodes together can open it early, and there's no slashing yet. Not post-quantum (that's on their roadmap for 2027–28). The docs don't cover front-running at the moment of reveal: the reveal is a public transaction.
- **Usage:** third-party analysis reported only 8 covenants by late October.

### What it means for Cloak
Cloak's limit orders can work at two levels of privacy:

| | Level 1: the keeper holds the proof (note 03) | Level 2: Covenant-style sealed order |
|---|---|---|
| Who placed it | Hidden (relay, private balance) | Hidden |
| The limit and size before fill | The keeper sees them, but not whose they are | **Nobody** (unless k nodes collude) |
| Can someone trade ahead | Only the keeper, which knows the order but not the person | Only at the moment of reveal, like any swap |
| Funds | Stay in the vault as a note; cancel by spending the note | Same (the sealed payload is Cloak's ready-made proof) |
| What's needed | Today's contracts plus keeper state on disk | A committee that watches Elysium prices. Nillion is on Ethereum only, so Cloak would need Nillion on Elysium, or its own small committee using the BLS12-381 support Elysium already has (EIP-2537) |
| Size | Medium (keeper and app) | Large (new network or partner) |

**Recommendation:**
- Build **Level 1** first. It already beats privacycash.fun (whose operator reads every order and knows who placed it) and every public DEX limit order.
- Talk to Nillion about Elysium for **Level 2**. Cloak's ready-made Groth16 proof is a natural Covenant payload: the proof itself is the instruction, so nodes never touch funds.
- For both: send fills through the relay to the sequencer directly. Elysium orders first come, first served, with no public mempool to watch (checked Nov 29). That narrows trading-ahead to whoever runs the keeper or the sequencer.

**Before building Level 1:**
- keeper state on disk (it's in memory today);
- how expiry is enforced (an app rule, or a deadline in the escrow);
- big orders fill in parts (one note per proof);
- a fill fee for the keeper, possibly Cloak's 0.25% trade fee.

## Why privacycash.fun has nothing to take
- **They don't use seats.** Creators launch from their own wallet, publicly. Privacy comes from Helius's Privacy Rings, which **encrypt amounts but leave wallet addresses public** ("Confidential, not anonymous").
- Their "PRVMAX" vaults are keypairs derived from the wallet and funded publicly. By their own words, "not a disguise". That's weaker than Cloak's seats, which are funded from a private balance and driven by the relay.
- Their proofs are made in Helius's server enclave, their proving keys come from one person, and an operator reads every order.
- Cloak is ahead on all of these. The ideas that came out of the review (limit orders, shield-and-buy) Cloak builds on its own stack.

## Sources
- [Nillion: The road to Encrypted Markets](https://nillion.com/news/the-road-to-encrypted-markets)
- Nillion docs: [Blacklight L1 overview](https://docs.nillion.com/blacklight/l1/overview), [how it works](https://docs.nillion.com/blacklight/l1/how-it-works), [cryptography](https://docs.nillion.com/blacklight/l1/cryptography), [contracts](https://docs.nillion.com/blacklight/l1/contracts)
- [Blocmates: Private Money Isn't Enough](https://www.blocmates.com/articles/private-money-isnt-enough)
- [Nillion on X: Covenants](https://x.com/nillion/status/2092582883932439002)
