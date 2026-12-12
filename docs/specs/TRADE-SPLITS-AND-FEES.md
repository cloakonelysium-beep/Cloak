# Open: trades in parts, and $CLOAK's holder fees in Gloam's vault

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
- It's a new contract (built into the router of the post-quantum baseline, since nothing is frozen now), so: tests, a testnet deploy and a
  battle test (D-05, D-08), then a mainnet deploy next to the current router, and the SDK and keeper relaying it.
- Open design points: how many notes per swap (gas and the relay's revert cap), what happens if one unshield in the
  set fails (the escrow must refund the others, or the whole call reverts), and whether the relay takes a
  multi-proof call.

**Cheaper alternatives** (not fixes): cap batch mode at 3 orders, which leaves more of each trade in the balance for the
next round; or prefer, when choosing which note to spend, the one that leaves the fewest small notes behind.

## 2. $CLOAK's holder fees that land in Gloam's vault

### What it is

$CLOAK's token contract (Montra) pays every holder a share of its fees in HYPE ("holder rewards", read on chain:
`docs/token/MAINNET-TOKEN.md` on `cloak-token`). Shares are counted over every holder except the few the token's code
excludes forever (Uniswap's PoolManager, Montra's hook, the dead address). **Gloam's vault is not excluded**, so all
the $CLOAK held privately earns HYPE, and that HYPE lands at Gloam's vault address. The vault can't pass it on to the
notes inside it, so:

- private $CLOAK holders give up the HYPE that public holders get, which makes holding privately cost something;
- the HYPE piles up in Gloam's vault, where only Gloam's guard can move it;
- Cloak, as the token's maker, gets none of the fees earned by the $CLOAK that Cloak's own users hold privately.

### Why it's open

The vault and its guard are Gloam's, and the token's excluded list can't change. Options written so far: accept it and
say so on the site; ask Gloam to send that HYPE to `CloakBuyback` (it then buys and burns $CLOAK); or a later token
version that excludes the vault. It's with Bob and Gloam's founder (decision D-14 on `cloak-token`: holder rewards on
hold). The governor's own share already goes to the buyback on testnet (D-10).

### Related, for reference

Gloam's vault also takes **0.5%** (`withdrawFeeBps` = 50, read on mainnet Dec 3, 2026) on everything that leaves it,
trades included: a private buy pays it on the HYPE it spends. That's Gloam's standing fee, not part of this question.

## What changes when either is decided

A decision gets an entry in the decision log (kept privately, with Bob, or the product log), then a spec for any contract, then testnet.
The Trade page's fee line (`apps/web/src/pages/Trade.tsx`) and `docs/RULES.md` change with any fee change.
