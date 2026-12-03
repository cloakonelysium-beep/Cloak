# Open: trades in parts, and Gloam's fee on trades

Status: **open, parked by Bob on Dec 3, 2026.** Nothing is being built for either until Bob decides. Both are listed
under "Open problems" in `docs/ROADMAP.md`.

## 1. A trade goes in several parts (the multi-note router)

### What users see

An instant private trade sometimes goes in several trades one after another ("6 trades"), even when the amount is far
below Gloam's vault cap (12 HYPE per deposit on mainnet). Until Dec 3 the app said the split was "since the private
vault takes this much at a time", which was wrong in most cases.

### Why it happens

There are three separate causes. The app now names the one that applies (`tradePlanWhy` in the SDK, the "Parts" line
on the Trade page, commit `258f7fc` on `continuous-innovation`).

1. **Batch mode, on purpose.** A batch trade becomes up to 6 standard-size orders (1, 2 or 5 × 10ⁿ: for example
   2 + 1 + 0.5 + 0.2 + 0.1 + 0.05). Standard sizes are what hide the amount among a round's orders. The page now says so,
   and that Instant gives one trade.
2. **Instant mode, notes.** One trade spends exactly one note. Gloam's circuits are fixed: a private send is one note
   in, two out (payment and change), and nothing merges notes. Every trade, its change and its refunded buffer leave
   another note, so a balance that has been used a lot sits in many small notes. A trade bigger than the largest note
   must go in parts, one per note.
3. **Instant mode, the cap.** A trade's output lands as one deposit in its vault, so it must fit that vault's
   per-deposit cap (12 HYPE on Gloam's vault, 500 USDC, 1,400 KNTQ). Only big trades hit this.

Cause 2 is the one that hurts. Each part is its own proof, relay, pool swap and price impact, and each part's buffer
comes back as yet another note, which makes the next trade split more.

### The fix on the table

**A router that takes several notes in one swap.** The swap's key would commit to a list of nullifiers instead of
one. Each note is unshielded into the same one-time escrow, and the escrow swaps the total once, then deposits one
output note. That's one trade on the pool and one output, with several spend proofs on the device (about 4 s each).

- It works within Gloam's fixed circuits: it only uses unshield and shield, as the router does today.
- It's a new contract (`CloakRouterV4` is frozen at the audit commit), so: a new file, tests, a testnet deploy and a
  battle test (D-05, D-08), then a mainnet deploy next to the current router, and the SDK and keeper relaying it.
- Open design points: how many notes per swap (gas and the relay's revert cap), what happens if one unshield in the
  set fails (the escrow must refund the others, or the whole call reverts), and whether the relay takes a
  multi-proof call.

**Cheaper alternatives** (not fixes): cap batch mode at 3 orders, which leaves more of each trade in the balance for the
next round; or prefer, when choosing which note to spend, the one that leaves the fewest small notes behind.

## 2. Gloam's fee on trades

### What it is

Gloam's vault charges **0.5%** (`withdrawFeeBps` = 50, read on mainnet Dec 3, 2026) on everything that leaves it,
including what leaves it to trade. A private buy spends HYPE out of Gloam's vault, so the trader pays Gloam 0.5% on top
of the pool's fee and slippage. A sale into HYPE pays Cloak's trade fee (0.25%) instead. Cloak's own launch and
ecosystem vaults charge 0% on mainnet.

So a round trip (buy, then sell) costs about 0.5% (Gloam) + 0.25% (Cloak) + the pool fee both ways. The fee is a
percentage, so splitting a trade into parts doesn't add to it.

### Why it's open

Gloam's vault and its fee are Gloam's. Cloak can't change or route around them without moving users' HYPE out of
Gloam's vault, which isn't on the table. Whether trades should pay Gloam's full withdrawal fee is a partnership
question for Bob and Gloam's founder, together with holder rewards (D-14).

## What changes when either is decided

A decision gets an entry in `docs/token/DECISIONS.md` (or the product log), then a spec for any contract, then testnet.
The Trade page's fee line (`apps/web/src/pages/Trade.tsx`) and `docs/RULES.md` change with any fee change.
