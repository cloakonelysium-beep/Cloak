# $CLOAK contracts: access review

Every function that changes state, who can call it, and the worst it can do. Reviewed Dec 2, 2026, on branch
`cloak-token`, for `CloakBurner`, `CloakBuyback`, `CloakGovernor` `TestCloak`, and the live $CLOAK token (`MAINNET-TOKEN.md`). Redo this review whenever one of
these contracts changes, and before mainnet (D-08).

Read-only functions (`view`, `pure`) are left out: they can't change anything.

## Who the roles are

| Role | Who it is | Notes |
|---|---|---|
| Anyone | any wallet or contract | includes attackers |
| Treasury | Cloak's treasury (a Safe on mainnet; the testnet main wallet on testnet) | also the ecosystem reserve (D-07) |
| Keeper | a hot key the keeper service runs | named by the treasury, can be none |
| Guardian | Cloak's owner wallet (the Safe on mainnet) | the governor's only privileged role |
| Owner key | the person behind one private governance action | proves it by signing; never a public wallet |
| PoolManager | Uniswap v4's PoolManager | only inside a swap the contract itself started |

## CloakBurner

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `burn()` | anyone | burns everything the burner holds (token's `burn()`, else the dead address) | someone burns a little earlier than planned; that's the point |

No owner, no admin, nothing else. Nothing leaves except by burning.

## CloakBuyback

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `receive()` | anyone | sends HYPE in | a gift to the buyback |
| `split()` | anyone | 40% of new HYPE to the treasury, 60% to the budget; any $CLOAK to the burner | runs the split earlier than the keeper would |
| `sweep(token)` | anyone | 40% of a new token balance to the treasury, 60% kept to sell; wrapped HYPE unwrapped | someone sweeps a junk token they sent: the treasury gets junk, nothing else changes |
| `sellToken(pool, amount, floor)` | keeper only | sells up to the token's 60% for HYPE, which can only come back into the budget | a bad keeper sells swept tokens at a poor price. It can't send them anywhere, can't sell $CLOAK, and can only use pools with no hook or the two hooks fixed at deploy |
| `observe()` | anyone | records the pool's price, at most once per 5 minutes | someone records a pushed price. The buy uses the median, so one bad sample changes nothing (tested); several cost the pool fee both ways each time, more than a buy could lose |
| `buy()` | keeper; anyone after 2 days with no buy | spends one small piece of the budget on $CLOAK, 75% burned, 25% to the treasury | see "Changes made" below |
| `setKeeper(k)` | treasury only | names the keeper, or none | the treasury names a bad keeper (see `sellToken`) |
| `unlockCallback(...)` | PoolManager only, only during the contract's own swap | performs that swap | none: any other call reverts |

What nobody can do: take the budget, the tokens waiting to be sold, or the bought $CLOAK anywhere except the fixed
splits; change the splits, the pool, the burner, the treasury or a limit.

## CloakGovernor

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `propose` | anyone, with a spend proof | opens a proposal with the action the owner key chose, and burns its submission deposit at once (D-12) | none beyond the rules: the key fixes the action, so a copier can't change it |
| `placeDecisionDeposit` | anyone, with a spend proof | starts a proposal deciding, or queues it | every proposal has already burned its submission deposit; spam that loses burns the decision deposit too |
| `vote` | anyone, with a spend proof | votes as the key says | none: the key fixes the proposal, choice and conviction |
| `revote`, `removeVote` | anyone sending the owner key's signature | changes or removes that vote while voting is open | none without the owner's signature (nonce, chain and contract are in it) |
| `finish`, `expire`, `advance` | anyone | moves proposals on when their time comes (`finish` burns the decision deposit of a rejected proposal) | none: they only do what the rules say at that time |
| `release` | anyone sending the owner key's signature | puts free $CLOAK back into the vault as the signed notes | none without the signature |
| `exit` | anyone sending the owner key's signature | sends free $CLOAK to the address the owner signed | none without the signature |
| `exitAfterTimeout` | anyone, after the key's own timeout | sends free $CLOAK to the fallback the key named | none: the owner chose both the timeout and the fallback (0 turns it off) |
| `applyParams` | anyone, 3 days after `queueParams` | applies the queued rules to proposals made after that | none: the guardian queued them in public |
| `cancel(id, reason)` | guardian | stops a live proposal; the decision deposit and every vote come back | the guardian stops a proposal (public, with a reason) |
| `kill(id, reason)` | guardian | stops a live proposal and **burns its decision deposit** | **the guardian burns up to 500,000 $CLOAK of someone's decision deposit.** See open questions |
| `queueParams(p, cap)` | guardian | queues new rules and cap, live after 3 days, within hard limits in the code | public 3-day notice; existing proposals keep their rules |
| `lowerMaxLocked(to)` | guardian | lowers the cap at once; new actions above it are refused | the guardian pauses new governance actions. Nothing held moves |
| `offerGuardian`, `acceptGuardian` | guardian, then the new guardian | two-step handover | none: the new guardian has to accept |
| `receive()` | anyone | sends HYPE in (the token's holder rewards, pushed) | a gift that goes to the buyback |
| `forwardHolderRewards()` | anyone | claims the governor's $CLOAK holder rewards and sends all its HYPE to `rewardsTo` (the buyback, fixed at deploy) | someone forwards earlier than the keeper would. Nothing can send the HYPE anywhere else |
| `GovAccount.run` | the governor only | moves the action's $CLOAK into the governor | none: every other caller is refused |

What nobody can do, the guardian included: move anyone's $CLOAK except back to its owner (as notes, or to an address
the owner signed, or the owner's own fallback), and the burns the rules name.

## CloakPremiumConfig

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `tighten(boost, threshold)` | owner | gives holders less at once (lower boost, higher threshold, premium off) | the owner turns premium off for sales made from now on. Live sales keep their numbers |
| `queue(boost, threshold)`, `cancelQueued()` | owner | queues more for holders, public for 3 days | none before 3 days pass, in public |
| `applyQueued()` | anyone, 3 days after `queue` | applies the queued numbers | none: it was public for 3 days |
| `offerOwner`, `acceptOwner` | owner, then the new owner | two-step handover | none: the new owner has to accept |

## CloakDropPremium (and its factory)

Everything `CloakDrop` has, unchanged (reviewed with the audit), plus:

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `commitHolder(commitment, sealedBid)` | a bid account in this drop's holder gate, notes unspent | places a holder bid | none: a non-holder is refused, and a holder whose notes are spent before opening bids as the public |
| `createDrop` (factory) | anyone | makes a drop, which opens its own holder gate | someone opens gates nobody uses: they cost the creator gas only |

## CloakAuctionPremium (and CloakPremiumFactory)

Everything `CloakAuction` and `CloakFactory` have, unchanged (reviewed with the audit), plus:

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `commitHolder(commitment, sealedBid)` | a bid account in this launch's holder gate, notes unspent | places a holder bid | none: a non-holder is refused; a holder whose notes are spent before opening bids as the public; a holder winner never pays under the creator's minimum or above its own bid |
| `createLaunch` (factory) | anyone | makes a launch, which opens its own holder gate | as `CloakFactory` |

## TestCloak (testnet only)

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `mint(to, amount)` | anyone, to themselves | at most 100,000 a day per address, never past 1,000,000,000 in all | someone uses many addresses to empty the faucet's half. The deployer keeps the other half for the pool and the treasury |
| `burn(amount)` | any holder | burns their own | none |
| `transfer`, `transferFrom`, `approve` | holders | plain ERC-20 | none |

## Changes made in this review

1. **`CloakBuyback.buy()` is now the keeper's.** Before, anyone could call it at any time. That let someone trade the
   price up to the edge of the 1% band, trigger a buy, and sell back into it. Now only the keeper buys, at its random
   time. If no buy has happened for 2 days (from the deploy, or the last buy), anyone may, so the engine never stops if
   the keeper does. Tested.
2. **`CloakBuyback.observe()` can't run inside another of the contract's calls.** A pool hook calling it during a buy
   could otherwise have recorded the price mid-swap.
3. **`TestCloak` has a capped faucet.** Before, anyone could mint any amount on testnet. That made testnet votes and
   burn totals meaningless: one wallet could out-vote everyone, or inflate the supply so no proposal reached support.
   Now it's capped at mainnet's 1,000,000,000, with 100,000 a day per address. Tests that need free minting use
   `TestBurnable`, which is never deployed.
4. **The governor passes $CLOAK's holder rewards to the buyback** (D-10). Found on chain: $CLOAK pays holders HYPE,
   and the governor holds locked $CLOAK for weeks with no way to take or pass on that HYPE. And burned deposits are
   burned at once now, so the burner never sits on $CLOAK earning rewards it can't take.

## Open questions for Bob

1. **The guardian's `kill` burns deposits.** That's Polkadot's model, for spam. It also means a stolen or careless
   guardian key could burn real people's deposits. Options: keep it (the guardian is the Safe, so several people must
   sign); let `kill` burn only the submission deposit; or remove `kill` and keep `cancel`.
2. ~~**The guardian can lower the cap at once** (`lowerMaxLocked`), which pauses new governance actions. Keep it?~~
   Closed: kept (D-13).
3. **Private $CLOAK's holder rewards land in Gloam's vault**, where its owners can't get them. See
   `docs/token/MAINNET-TOKEN.md`. On hold while Bob and Gloam's founder discuss it (D-14).

## Still to test on testnet (D-08)

Every row above, called by the right role and by the wrong one, on the deployed contracts, recorded in
`docs/token/TESTNET.md`.
