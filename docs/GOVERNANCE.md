# $CLOAK governance: private conviction voting (spec, v1)

Status (Dec 12): **live on testnet** (`CloakGovernor` `0x5043…41a8`, the post-quantum baseline, with lockers earning
their HYPE, D-17). **Mainnet with the post-quantum switch** (D-26), on Gloam's post-quantum vault, where $CLOAK is
listed, with at most 300,000,000 $CLOAK locked in all.

## In one paragraph

Holders propose and vote by locking $CLOAK, and a vote counts for more the longer it's locked (Polkadot's conviction
voting). **Every action comes from a private balance**: proposals, deposits and votes are made by one-time escrows
funded from Gloam's vault, never from a wallet. So the public sees that someone locked 50,000 $CLOAK for 4 weeks and
voted Yes, but not who. Results are carried out by Cloak's owner wallet (later the Safe), and the page shows that they
were.

## Why private only

- It's the point of Cloak: nobody can see how a wallet voted, or how much it holds, or punish it for its vote.
- Every vote moves $CLOAK through Gloam's vault, which deepens the private pool everyone else hides in.
- Gloam's 0.5% exit fee applies when $CLOAK leaves the vault to vote. That stays: half of it comes back to Cloak and
  funds the buyback.

## The rules (Polkadot's model, scaled down)

Polkadot's values, from its wiki (Nov 2026), are in brackets.

| Rule | Cloak v1 | Polkadot |
|---|---|---|
| Tracks | One, "General" | 15+ tracks by power and amount |
| Submission deposit | 10,000 $CLOAK (0.001% of 1B). Burned the moment the proposal opens, whatever happens to it (D-12) | 10 DOT, every track, same refund rules |
| Decision deposit | 500,000 $CLOAK (0.05%). Anyone may seed it, in any amounts, until it's full (D-23). Each seed is back if the proposal passes, is cancelled or the deposit isn't filled in time; the counted part burns if it's rejected or killed (D-12) | 1 DOT (Small Tipper) to 100,000 DOT (Root) |
| No decision deposit | The proposal expires after 3 days (the submission deposit is already burned) | 3 days |
| In voting at once | 3; the rest queue in order | Root 1, spenders 2 to 5, tippers 100 to 200 |
| Voting period | 7 days | 28 days |
| Confirmation | The result has to hold for the last 24 hours | 1 to 7 days |
| Before it takes effect | 1 day, then Cloak's 3-day timelock for anything that loosens a rule | 10 minutes to 1 day |
| To pass | More than 50% Yes (conviction-weighted), and at least 1% of circulating $CLOAK voting (Yes + Abstain, no conviction) | Approval and support curves that fall over the decision period |
| Conviction | 0.1x with no lock, then 1x, 2x, 3x, 4x, 5x, 6x for 1, 2, 4, 8, 16, 32 periods of 7 days | The same (7-day periods) |
| Lock on the losing side | None: it unlocks when voting ends | The same |
| Choices | Yes, No, Abstain (Abstain carries no conviction) | Aye, nay, abstain, split |
| Spam | The owner wallet can cancel (deposits back) or kill (deposits burned), with a public reason | A Canceller and a Killer track |

The $CLOAK amounts are placeholders until $CLOAK has a price, and governance can change them later (through the
owner wallet in v1).

## How a private vote works

1. **Lock.** The app spends a $CLOAK note from Gloam's vault into a one-time escrow (CREATE2, bound by the proof),
   the same pattern as `CloakGloamBids`. The escrow's key commits to the proposal, the choice, the conviction and the
   owner's return key. The relay sends it, so no wallet appears.
2. **Vote.** The escrow locks its $CLOAK in `CloakGovernor` and records the vote. The governor accepts votes and
   deposits only from these escrows.
3. **Unlock.** When the lock ends (at once for the losing side and for no conviction), anyone may call `release`. The
   $CLOAK goes back into Gloam's vault as a new note for the owner's return key. Deposits are free.
4. **Change or remove a vote** while voting is open: the owner signs for its escrow (as `ownerCall` does for bids).

**Public:** each vote's amount, conviction, choice and escrow address, and each proposal's text and deposits.
**Private:** who is behind any of them, and whether two votes are the same person.

## Things to get right

- **Gloam's caps on $CLOAK.** Gloam starts new assets small. A large lock coming back may not fit one deposit (it's
  split into parts, as the app already does), and if the vault's total cap is full it can't go back in at all. The
  escrow must then hold it, claimable later, never send it anywhere public.
- **Gloam must list $CLOAK first** (their 3-day timelock). On testnet, Cloak's test vault lists a test $CLOAK.
- **An audit before big amounts.** The governor holds every locked $CLOAK. Start with a cap on the total it holds.
- **Binding by process in v1.** The governor records results; the owner wallet carries out what passes within its
  existing powers, and the page links each execution. Governance executing on its own is v2, after the audit.

## Holder rewards on locked $CLOAK (D-17, replacing D-10)

$CLOAK on Montra pays its holders HYPE. The governor holds everyone's locked $CLOAK, so it earns those rewards, and
they go to the people who locked it. Each action (a proposal, a seed, a vote) earns its share of every bit of HYPE
that reaches the governor while its $CLOAK is held there: its amount times how long it was held, by a running
reward-per-locked-token index. Before any change to what's held, the governor claims from $CLOAK, so a share is
counted before the $CLOAK leaves and a newcomer can't take an earlier share (`collectHolderRewards()` does the same
for anyone, and the keeper calls it daily). The HYPE is paid with the $CLOAK: at release as HYPE notes into the
locker's private balance, at exit to the same address. Every action is its own one-time account, so nobody learns who
earned what. HYPE that arrives while nothing is held waits for the next lockers. `rewardsOf(account)` reads what an
action is owed.

## Build plan

1. A test $CLOAK on testnet, listed in Cloak's test vault, and one config entry per network.
2. `CloakGovernor` and its vote escrow (`contracts-gloam`), with forge tests (conviction maths, deposits, expiry,
   queue, cancel and kill, release, caps).
3. SDK: propose, place a decision deposit, vote, change, release, read proposals.
4. The governance page (`/app/govern`): proposals, their state and tallies, voting from the private balance, your
   locks and when they release.
5. Testnet end to end, then mainnet once the contract address and Gloam's listing are in.
