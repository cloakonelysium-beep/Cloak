# Cloak's new contracts: access review

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Every function that changes state, who can call it, and the worst it can do. First reviewed Dec 2, 2026, on branch
`cloak-token`, for `CloakBurner`, `CloakBuyback`, `CloakGovernor` `TestCloak`, and the live $CLOAK token (`MAINNET-TOKEN.md`).
**Redone Dec 4, 2026, on `continuous-innovation`**, against what is deployed on testnet: the contracts above, plus router
V5 and its settings and trade fee, launch vault 2 and ecosystem vault 2 with their guards, the second private-bids
contract, and the premium auctions of existing NFTs. Every function was taken from the compiled ABIs and every role
holder read from the chain. Redo this review whenever one of these contracts changes, and before mainnet (D-08).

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

## Who holds each role on testnet (read from the chain, Dec 4)

| Role | Holder |
|---|---|
| Main wallet: treasury, guardian, router settings admin, trade fee owner, launch vault 2 admin and pauser, ecosystem vault 2 pauser, both new guards' controller, the vaults' fee recipient | `0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6` |
| Buyback keeper (named by the treasury on Dec 4; also the keeper and relayer service) | `0x04B675C9994e5936Bff2571b8739D41224fCB474` |
| Owner of launch vault 2 / ecosystem vault 2 | their `VaultOwnerGuard`s, `0x5b4f…8f45` / `0xf050…2d40` |
| Pending handovers | none (no pending admin, owner or controller anywhere) |

Every new vault has **ended its setup** (`setupMode` false): its verifiers can't change, and its deposit limits and fee
change only through its guard's 3-day public queue, or downward at once. On mainnet the main wallet's roles go to the
2-of-3 Safe (SECURITY.md).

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
| `placeDecisionDeposit` | anyone, with a spend proof | adds a seed to a proposal's decision deposit; the seed that fills it starts the proposal deciding, or queues it (D-23) | every proposal has already burned its submission deposit; spam that loses burns the decision deposit too |
| `vote` | anyone, with a spend proof | votes as the key says | none: the key fixes the proposal, choice and conviction |
| `revote`, `removeVote` | anyone sending the owner key's signature | changes or removes that vote while voting is open | none without the owner's signature (nonce, chain and contract are in it) |
| `finish`, `expire`, `advance` | anyone | moves proposals on when their time comes (a rejected proposal's seeds become forfeit, see `burnForfeited`) | none: they only do what the rules say at that time |
| `release` | anyone sending the owner key's signature | puts free $CLOAK back into the vault as the signed notes | none without the signature |
| `exit` | anyone sending the owner key's signature | sends free $CLOAK to the address the owner signed | none without the signature |
| `exitAfterTimeout` | anyone, after the key's own timeout | sends free $CLOAK to the fallback the key named | none: the owner chose both the timeout and the fallback (0 turns it off) |
| `applyParams` | anyone, 3 days after `queueParams` | applies the queued rules to proposals made after that | none: the guardian queued them in public |
| `cancel(id, reason)` | guardian | stops a live proposal; the decision deposit and every vote come back | the guardian stops a proposal (public, with a reason) |
| `burnForfeited(account)` | anyone | burns the counted part of one seed on a rejected or killed proposal, once (release and exit do it first) | none: it only burns what the rules already forfeited |
| `kill(id, reason)` | guardian | stops a live proposal and **makes its decision deposit forfeit** (every seed's counted part burns) | **the guardian burns up to 500,000 $CLOAK of someone's decision deposit.** See open questions |
| `queueParams(p, cap)` | guardian | queues new rules and cap, live after 3 days, within hard limits in the code | public 3-day notice; existing proposals keep their rules |
| `lowerMaxLocked(to)` | guardian | lowers the cap at once; new actions above it are refused | the guardian pauses new governance actions. Nothing held moves |
| `offerGuardian`, `acceptGuardian` | guardian, then the new guardian | two-step handover | none: the new guardian has to accept |
| `receive()` | anyone | sends HYPE in (the token's holder rewards, pushed) | a gift that goes to the buyback |
| `collectHolderRewards()` | anyone | claims the governor's $CLOAK holder rewards and counts them for the actions holding $CLOAK now (D-17) | someone counts earlier than the keeper would. It moves no HYPE: HYPE leaves only to an action's own release notes or its owner-signed exit address |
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

## CloakRouterV5 (router V5)

No owner. What it may route through lives in `CloakRouterSettings`.

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `swap(...)` | anyone relaying a note owner's spend proof and the owner key's terms | spends exactly that note, buys exactly the output the owner signed, deposits it as the owner's new note, keeps the rest for the owner | none beyond the signed terms: the proof fixes the note, the key fixes the output and the input cap |
| `claim(id, deposit, sig)`, `exit(id, to, sig)` | anyone with the owner key's signature | brings what a swap is owed back as a note, or to an address the owner signed | none without the signature |
| `rescue(key)` | anyone, after the swap's deadline | marks the whole input owed back to the owner, if the swap never ran | none: it only makes the owner's own money claimable |
| `unlockCallback(...)` | the PoolManager, only during the router's own swap | performs that swap | none: any other call reverts |

What nobody can do: send calldata it is handed, move a note's money anywhere but its owner's new notes, or route through
a pool that isn't allowed (no hook, Cloak's launch hooks, an approved hook, or an approved V2 pair).

## CloakRouterSettings

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `queueSetting(addHook / addV2Factory / setMaxHops)` | admin | queues a loosening, public for 3 days | none before 3 days pass, in public |
| `applySetting(...)` | anyone, 3 days after | applies it | none: it was public for 3 days |
| `cancelSetting(...)` | admin | drops a queued one | none |
| `removeHook`, `removeV2Factory`, `lowerMaxHops` | admin | tightens at once | the admin turns routes off; trades through them stop, nothing held moves |
| `transferAdmin`, `acceptAdmin` | admin, then the new admin | two-step handover | none: the new admin has to accept |

Worst case of a bad setting (an approved hook or pair that misbehaves): a swap through it reverts, or keeps the price
buffer its trader allowed. The input never passes what the note brought, and the output is what the owner signed.

## CloakTradeFee (router V5's)

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `lower(bps)` | owner | lowers the fee at once | none for users |
| `queue(bps, treasury)`, `cancel()` | owner | queues a higher fee or a new treasury, public for 3 days | none before 3 days, in public; never above 1% (hard bound) |
| `applyQueued()` | anyone, 3 days after | applies it | none: it was public for 3 days |
| `transferOwnership`, `acceptOwnership` | owner, then the new owner | two-step handover | none |

Today: 0.25%, paid to `CloakBuyback`.

## CloakLaunchVault2 and CloakEcosystemVault2

Gloam's vault code (`ShieldPoolCore`), unchanged, so its own functions are as Gloam's audit reviewed them: `shield`,
`transfer`, `unshield` and `shieldBound` take a proof and can only move the prover's own notes; `collectFees` (anyone)
pays the vault's fee to its fixed recipient; the setup-only setters are closed (setup ended). Cloak's additions:

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `admitLaunch(factory, i)` (launch vault 2) | anyone | lists a settled launch of an approved factory, at the vault's launch caps | none: only an approved factory's own settled launch |
| `queueSetting(addFactory / setLaunchCaps)` (launch vault 2) | admin | approves a factory or raises launch caps, public for 3 days, within hard bounds | none before 3 days, in public |
| `removeFactory` | admin or pauser | stops a factory's admissions at once | admissions from that factory stop. v2's factory was removed Dec 4 (Bob): premium launches only |
| `lowerLaunchCaps` | admin | lowers caps for launches admitted from now on | none for existing tokens |
| `pauseAdmissions`, `blockLaunch` (launch vault 2), `pauseListings` (ecosystem vault 2) | pauser | pauses new admissions or listings, or blocks one token's admission | new tokens can't join; nothing held moves |
| `transferAdmin`, `acceptAdmin` | admin, then the new admin | two-step handover | none |
| listing a token (ecosystem vault 2) | the guard's controller, through the 3-day queue | the first deposit limit for a token, checked by `checkListable` (no pause, real code, 6 to 18 decimals, sane supply, not in another vault, not listed by Gloam) | none before 3 days, in public |

## VaultOwnerGuard (both new vaults)

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `queueChange`, `executeChange`, `cancelChange` | controller | forwards only `setDepositLimit` and `setWithdrawFee` changes, through the vault's 3-day queue | none before 3 days, in public |
| `lowerDepositLimit`, `lowerWithdrawFee` | controller | lowers at once | deposits limited; nothing held moves |
| `sweepStrayNative` | controller | takes HYPE sent to the vault by mistake (not users' notes) | none for users |
| `transferController`, `acceptController`, `acceptVaultOwnership` | controller, then the new controller | two-step handovers | none |

## CloakGloamBids (the second one, on launch vault 2)

The same contract as the first (no owner), bound to launch vault 2.

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `place(...)` | anyone relaying a spend proof and the owner key's signature | funds the one-time bid account from that note and places the bid the owner signed | none beyond the signed bid |
| `finish`, `exit`, `ownerCall` | anyone with the owner key's signature | brings winnings and refund back as the owner's notes, sends them where the owner signed, or makes one call the owner signed (moving won NFTs) | none without the signature |
| `exitAfterTimeout` | anyone, after the key's own timeout | sends what's left to the fallback the owner named | none: the owner chose both |

## CloakEscrowDropPremium (and CloakPremiumEscrowDropFactory)

Everything `CloakEscrowDrop` has, unchanged, plus `commitHolder` (as `CloakDropPremium`'s):

| Function | Who | What it can do | Worst case |
|---|---|---|---|
| `commitHolder(commitment, sealedBid)` | a bid account in this auction's holder gate, notes unspent | places a holder bid | none: a non-holder is refused; a holder whose notes are spent before opening bids as the public |
| `mintUnsold`, `recoverUndelivered` | the seller only | takes back unsold tokens, or a token the collection refused to deliver | none for bidders |
| `claim`, `claimTo`, `claimBatch`, `withdrawRefund` | anyone; `claimTo` the bidder | delivers a bid's tokens and refund to the bidder | none: always to the bidder |
| `withdrawProceeds`, `collectFees` | anyone | pays the seller's proceeds and Cloak's fee to their fixed destinations | none |
| `activate` | the factory only | opens bidding once every token is in escrow | none |
| `createDrop` (factory) | anyone owning the tokens | escrows them and makes the auction, which opens its own holder gate | as `CloakEscrowDropFactory` |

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
4. **The governor passes $CLOAK's holder rewards to the buyback** (D-10, replaced Dec 11 by D-17: lockers earn them, paid at release and exit). Found on chain: $CLOAK pays holders HYPE,
   and the governor holds locked $CLOAK for weeks with no way to take or pass on that HYPE. And burned deposits are
   burned at once now, so the burner never sits on $CLOAK earning rewards it can't take.

## Findings, Dec 4 review

5. **Router V5's deploy script hardcoded a 0.5% withdrawal fee for the new vaults.** Mainnet's launch and ecosystem
   vaults charge 0% (RULES.md), and Cloak's fee is the trade fee. Harmless on testnet, but the script is the starting
   point for mainnet. Fixed: the fee is now a named setting in the script, with a note that mainnet's must be 0; the
   script also notes that mainnet's launch vault 2 lists the premium factory alone.
6. **A failed launch could be admitted to a launch vault** (it counts as settled). Its token has no pool, so it was
   harmless, but it showed up as a "token trading privately" (mainnet: 4 counted, 2 real). Fixed in the keeper (failed
   launches are skipped) and the volume page. A vault can't unlist, so the two on mainnet stay, unused.
7. **Launch vault 2 admitted v2's factory too.** Anyone could have admitted an earlier launch's token there as well as
   in launch vault 1, leaving deposits in vault 2 that no route trades. Fixed Dec 4 (Bob): v2's factory removed from
   launch vault 2, which now admits premium launches only (`e2e-gloam/testnet-lv2-remove-v2-factory.mjs`, transaction
   `0xaedd86e764de58742e9e1379b819eae9fe434652905e801976c5779ffc647168`).
8. **All handovers are two-step, no handover is pending, and every new vault has ended setup.** Nothing to fix.

## Open questions for Bob

1. **The guardian's `kill` burns deposits.** That's Polkadot's model, for spam. It also means a stolen or careless
   guardian key could burn real people's deposits. Options: keep it (the guardian is the Safe, so several people must
   sign); let `kill` burn only the submission deposit; or remove `kill` and keep `cancel`.
2. ~~**The guardian can lower the cap at once** (`lowerMaxLocked`), which pauses new governance actions. Keep it?~~
   Closed: kept (D-13).
3. **Private $CLOAK's holder rewards land in Gloam's vault**, where its owners can't get them. See
   `docs/token/MAINNET-TOKEN.md`. Closed Dec 11 (D-25): Gloam sends that HYPE to Cloak's buyback through its next
   Elysium vault.
4. **The buyback's hidden hour shows on chain about 30 minutes early** (SECURITY-REVIEW.md S-2): its price samples start
   in the `window` before the hour. The contract's bounds keep the cost small. Options: accept it; decoy samples at
   random times every Saturday (keeper only); random gaps between buys. Kept open for later (Bob, Dec 4).

## Still to test on testnet (D-08)

Every row above, called by the right role and by the wrong one, on the deployed contracts, recorded in
`docs/token/TESTNET.md`. The new contracts' rows are covered on forks of testnet with the live contracts (e2e parts 24
to 29, router V5's rehearsal) and in the unit, fuzz and invariant suites; the same calls on testnet itself wait for the
merged keeper and site.
