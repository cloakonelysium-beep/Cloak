# Premium bids for $CLOAK holders: specification

Status: **drops built and tested; launches next. Not deployed.** Testnet first (D-05), battle-tested before `main`
(D-08). Decision: D-02 (15% boost for holders of at least 1,000,000 $CLOAK, proven privately, on token launches and NFT
drops; contracts cap the boost at 30%; every delicate number behind a 3-day public timelock).

## 1. What a holder gets

A holder's bid **ranks as if it were 15% higher, and pays 15% less**:

- it ranks as `price × 1.15`;
- if it wins, it pays `clearing price ÷ 1.15`, never less than the creator's floor.

Everyone else's bid works exactly as before.

## 2. How a holder proves it, privately

Nobody shows a wallet or a balance. The bid comes from a private bid account (the one-time account Cloak's private
bids already use), and that account proves it holds at least the threshold:

1. When a premium sale is created, it opens its own gate in `CloakFundsGate` (already on mainnet): $CLOAK, the
   threshold copied from `CloakPremiumConfig`, closing **one second before bidding closes**.
2. The holder makes a funds proof (Gloam's circuit, final keys) that up to four of its unspent $CLOAK notes hold at
   least the threshold, **made for that bid account and that sale only**. Anyone may send it (the relay does). The
   same notes can't qualify a second account in the same sale.
3. The account bids with `commitHolder`. It's refused unless the account is in the gate with its notes unspent.
4. When the bid is opened (after bidding closes), the sale confirms the holding for good. If the notes were spent in
   the meantime, the bid **counts as a public bid**: no boost, nothing lost.

What it shows: that some bid account holds at least the threshold, never how much or whose. Like every funds proof, it
shows the notes' nullifiers, so a watcher sees when those notes are later spent.

**Lending.** A holder could make a proof for someone else's bid account. Each 1M $CLOAK can back only one account per
sale, so lending can't multiply the boost. That's accepted.

## 3. The settings: `CloakPremiumConfig`

Code: `contracts/src/CloakPremiumConfig.sol`. Tests: `contracts/test/CloakDropPremium.t.sol` (`CloakPremiumConfigTest`).

| | |
|---|---|
| `boostBps` | the boost, 1,500 (15%) at launch; 0 turns premium off; at most 3,000 (30%) |
| `threshold` | the $CLOAK a bid account must hold, 1,000,000 at launch |
| `token`, `gate` | $CLOAK and `CloakFundsGate`, fixed at deploy |
| Owner | Cloak's owner wallet (two-step handover) |

**One rule for changes:** anything that gives holders **less** (a lower boost, a higher threshold, premium off) applies
**at once** (`tighten`). Anything that gives them **more** (a higher boost, a lower threshold) is **queued and waits 3
days in public** (`queue`, then anyone calls `applyQueued`). Tightening clears a queued change.

Every sale copies the settings when it's created, so a change never touches a sale already running.

## 4. NFT drops: `CloakDropPremium`

Code: `contracts/src/CloakDropPremium.sol` (`CloakDropPremium` and `CloakPremiumDropFactory`). It's `CloakDrop` line
for line plus the holder class, so reviewing it means diffing the two files (about 55 lines each way).

- A third kind of bid next to public and WL: **holder**, with its own demand per price level (`demandHolder`).
- `commit(...)` is unchanged, so the app's existing drop bids and Cloak's private bids work as they are.
  `commitHolder(commitment, sealedBid)` places a holder bid.
- Settlement walks the public, WL and holder levels together from the highest score down. Ties at the clearing score
  are drawn by the same lottery.
- A holder winner pays `holderUnitPrice()`: clearing ÷ (1 + holder boost), never under the floor. WL and public
  winners pay as before.
- `HolderBid(id, confirmed)` is emitted when a holder bid is opened.

Tested (11): the drop opens its own gate with the right token, threshold and close; only holders bid as holders; a
holder outranks and pays less; never under the floor; a spent holder counts as public; the first second of reveals
confirms; public, WL and holder bids ranked together; claims and books balance; premium off; later changes don't touch a
live drop; the existing `commit` still works. The proof itself is Gloam's circuit, already tested with
`CloakFundsGate` in `contracts-gloam`; these tests use a stand-in gate with the same rules.

## 5. Token launches: next

A premium launch needs a new auction version (`CloakAuction` plus the holder class, the same way), a new factory, and a
new deployment of `CloakV4Hook` pointed at that factory (the hook names one factory, once). Old launches aren't
touched. The holder's discount comes out of the raise, so the creator gets a little less per token sold to holders;
the creator's floor is never broken. Built and specified here next.

## 6. Before mainnet

- End-to-end on testnet with real funds proofs through the relay (`docs/token/TESTNET.md`).
- The keeper opens holder bids like any other (reveal is unchanged).
- The app: a "Bid as a $CLOAK holder" option that makes the proof and uses `commitHolder`.
- `docs/token/ACCESS-REVIEW.md` covers these contracts.
