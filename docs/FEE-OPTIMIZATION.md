# Bringing the relay's costs down

Cloak pays the gas of every private action. The goal (Bob, Dec 23, 2026): **no single action costs the relay more than
$1.** Nothing here is built yet. It comes after the mainnet deploy.

## What an action costs

Measured on Dec 22 and 23, at 0.5 gwei (the lowest price mainnet accepts) and HYPE at $66.5.

| Action | Gas | HYPE | About |
|---|---|---|---|
| Auto-shield | 5.9M | 0.003 | $0.20 |
| Cash out | 23.1M | 0.012 | $0.75 |
| Private send | 24.6M to 26.8M | 0.013 | $0.80 to $0.90 |
| Swap, spending one whole note | 55.1M | 0.028 | $1.80 |
| Swap, spending part of a note | 81.6M | 0.041 | $2.70 |
| Swap, three notes in one trade | 105.0M | 0.053 | $3.50 |
| Swap, eight notes in one trade | | 0.13 | $8.60 |

**Under $1 means about 30M gas for the whole action.** Sends, cash outs and auto-shield are there. Swaps aren't.

**Where the gas goes.** A post-quantum proof is about 152 KB, and one Elysium transaction carries about 85 to 95 KB. So part
of each proof is first stored on chain, about 15M gas each, more than half of a swap. Spending several notes in one
trade saves gas: three notes cost 163.5M on the router before it.

## What the fees cover

Since Dec 23 a private swap pays Cloak 0.25% when it spends from Gloam's vault and 0.5% when it sells out of Cloak's
(`docs/RULES.md`). A percentage covers a big swap many times over and a small one not at all, because the gas is the same
for both. So the work below is about the gas first.

## Ideas, best first

1. **Skip the split.** Trading part of a note first splits it, a second proof and 27M gas. The router could take a
   whole note, spend only what the trade needs and give the rest back as a new note. That brings a trade of part of a
   note down to about $1.80. To check first: the whole note's size would show on chain, a privacy cost. Needs a new router.
2. **Whole proof in one transaction.** If one transaction could carry a full proof, a swap would take about 15M gas ($0.50),
   a send 10M and a cash out 9M. It depends on the chain's limit, so nothing is planned around it.
3. **Smaller proofs.** Any proof under about 85 KB gives the same saving without the chain. It depends on Gloam's circuits
   and on what stays safe against quantum computers.
4. **A flat network fee on swaps**, taken from the trade: about 0.015 HYPE, plus 0.0075 for each extra note. It covers the
   gas at any size, but it's heavy on a small trade.
5. **Say it before the trade.** Show when an amount is small enough that fees take a large part of it, or set a smallest
   swap.
6. **Fewer leftovers.** Claiming a swap's price buffer costs 5.6M gas. Leave it to be collected with the next trade when
   it's worth less than its gas.
7. **Prefer whole notes.** Pick notes that need no split when the amount allows it. An app change only.

## Users paying gas from their private balance

Added Dec 25 (research note 28, VANTA). VANTA's pool repays its relay inside the proof: every relayed transaction makes
one extra note, worth the gas, for the relay, so the user pays from their private balance and the relay is never out of
pocket. Cloak's relay pays today and gets nothing back. **No major change is needed for cash outs and swaps. Private sends
can't do it on Gloam's circuits.**

**What Gloam's circuits allow** (pinned `5e82e3cc`; they are fixed, AGENTS.md): `transfer` spends one note into exactly two
(the payment and the change), with no fee output. `unshield` pays the whole note to one public `recipient`, less Gloam's
0.5%. Neither has a relay fee, so VANTA's exact pattern needs Gloam to add one.

| Action | How the gas comes back | Change | Privacy |
|---|---|---|---|
| **Cash out** | The proof's `recipient` is a one-time forwarder address (CREATE2, salted with the real destination and the gas fee). After the unshield, anyone deploys it: it pays the fee to the relay and the rest to the destination. The proof binds the address, so nobody can redirect the money | One small new contract and a keeper change. About 0.1 to 0.2M more gas | Nothing new: a cash out's amount and destination are public already |
| **Swap** | The router takes the gas out of the trade's output, next to its 0.25% or 0.5% fee, before re-shielding it | A new router deploy (the deployed one is frozen for the audit) with an outside review, as idea 1 already needs | Nothing new: a swap's amounts are public in the router |
| **Private send** | No room in the proof. Paying the relay a separate note is a second proof, which doubles the gas | Not possible on Gloam's circuits. Ask Gloam for a fee output (the fix VANTA uses) | |
| **Confidential tokens** (the experiment) | Cloak writes its own circuits, so a relay fee note can be added from the start | Tell the experiment session before Phase 0's circuits are final | |

**To settle first:**
- **The quote.** The fee is fixed when the proof is made, and gas can move before it lands. Quote at the current price plus
  a margin, and let the relay refuse a fee that no longer covers it.
- **Small amounts.** A $10 cash out paying $0.75 of gas is a lot. Show the gas before the user confirms (idea 5), and
  keep relay-paid gas for amounts too small to carry it, if Bob wants.
- **Who pays.** This replaces Cloak paying gas with the user paying it. A flat network fee (idea 4) is the same thing
  taken as a fee. Pick one.

## Order

7 and 6 are app and keeper changes and can go first. Then 1, with an outside review of the router. 4 and 5 are Bob's call
once real numbers are in from mainnet. Users paying gas for cash outs (the forwarder) can go with 7 and 6. For swaps it
goes into the same new router as 1.
