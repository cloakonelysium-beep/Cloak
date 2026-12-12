# Keeper audit, Dec 12: does everything still go through?

After three rounds of relay restrictions (outside review, Dec 12), every transaction the keeper signs or relays was
checked against them, so none of Cloak's own functions is blocked by the guards meant for attackers. Bob's ask: start
from the basics, and watch anything that costs a lot of gas.

## 1. What the keeper signs for itself (never through the relay's rules)

Sent straight from the keeper's wallet by its own loops. The relay's allowlist, sale check, limits and reserve don't
apply to these. The reserve exists for them: below 0.05 HYPE the relay stops, so these keep their gas.

| Job | Where | Checked by |
|---|---|---|
| Launches: reveal sealed bids, settle, collect Cloak's fee, withdraw proceeds, sweep dust | `index.mjs` (the tick), the SDK's `Cloak` | `baseline-launch.mjs` (reveal, settle) |
| Drops and OTC sales: reveal, settle | `index.mjs` (`tickDrops`), the SDK's `CloakDrops` | live drop runs (Dec 11), section 3 |
| Launch vault: admit each settled launch | `gloamLoop.mjs` (`admitLaunch`) | `baseline-launch.mjs` |
| Batch rounds: register a market, settle a round, cancel one that couldn't settle | `gloamLoop.mjs` | `mainnet-baseline-flows.mjs` (a round of 6 orders) |
| Proof of funds: confirm a gate's entrants | `gloamLoop.mjs` (`confirm`) | `baseline-launch.mjs` (the holder gate) |
| Buyback: observe, split, buy | `buyback.mjs` | `mainnet-baseline-flows.mjs` |
| Governor: count holder rewards; finish, expire and advance on schedule | `index.mjs`, `govUpkeep.mjs` | `govUpkeep.test.mjs`, a dry run on the live testnet governor |
| Gasless OTC sales: send what a seller signed | `otc.mjs` | its own tests (unchanged today) |
| Launch vault fees for relay gas: `collectFees` | `gloam.mjs` | unchanged today |

None of these changed today except the governor upkeep (new).

## 2. What the keeper relays for users (through the relay's rules)

Every private action in the app reaches the chain one way: the SDK's `submit()` to the keeper's `/gloam/relay`. Every
function the SDK sends that way, and the rule it meets:

| User action | Function | Rule | Can a real user be refused? |
|---|---|---|---|
| Private send, cash out | vault `transfer`, `unshield` | a spend of the user's note | no |
| Spread-out cash outs | vault `unshield`, held by `/schedule` | as above; a refusal for low gas or a busy budget waits and retries, never drops (fixed today, see 4) | no |
| Payment memos | memo board `postMemo` | the memo budget | no |
| Swaps | router `swap`, `claim`, `exit`, `rescue` | allowlisted; each spends or is owner-signed | no |
| Batch orders | batcher `place`, `claim`, `claimMany` (and `exit`, `exitAfterTimeout`, `cancel` of a round with orders) | allowlisted | no |
| Bids (launches, drops, OTC sales) | bids `place` | a sale made by Cloak's factories, and the note spent in the same call. The app always spends and bids together | no |
| Bid results | bids `finish` | allowlisted (a proof and a signature) | no |
| Drop wins: claim, then each NFT out | bids `ownerCall` | a real open bid on a Cloak sale, to that sale or its collection; 40 a day per bid | no: a bid wins at most 20 NFTs, so at most 21 calls |
| Bid refunds after a timeout | bids `exitAfterTimeout`, `exit` | a real open bid on a Cloak sale; 3 and 4 a day per bid | no: one is needed |
| Receive addresses | receive `shield` | owner-signed | no |
| Proof of funds | gate `enter` | a proof | no |
| Governance | `propose`, `placeDecisionDeposit`, `vote`, `revote`, `removeVote`, `release`, `exit`, `exitAfterTimeout` | spends or owner-signed; a timeout exit needs a position that holds something | no |
| Moves out of an old vault | move routers `migrate` | a spend | no |
| Large post-quantum calls | written in parts by the relay itself through GloamProofStage | the call's own rule | no |

Not relayed, by design: `CloakReceive.sweep` (the app never sends it; the owner sends it from any wallet), anything
that succeeds without a spend or a signature (settle, checkpoint, gate creation, governor upkeep: the keeper does
those itself, section 1).

## 3. High gas

No relayed call has a gas cap. The ones added in the second pass were removed today: a drop win's claim mints every
NFT it won in one call, about 120k gas plus 55k per NFT (from the drop contract's tests), so a win of 9 or more NFTs
(up to 20 allowed) needs more than the 600k cap had allowed, and a timeout exit claims first. The largest calls
measured on the mainnet fork go through: a 6-order batch round (51.6M gas over 6 transactions), a private $CLOAK
trade (13.8M), a governance release with HYPE (11.2M over 2), a staged cash out (8.3M).

What bounds a loop now is that every guarded call needs a real bid or position, which costs real money to make, plus
the per-account limits, the hourly budget and the reserve.

## 4. Found and fixed in this audit

- **Gas caps would have refused big drop wins** (section 3). Removed.
- **A scheduled withdrawal could be dropped** if the relay refused it for low gas: the schedule counted it as a failed
  try and dropped it after 8 (about 36 minutes). Now a low-gas refusal waits and retries like a busy budget does
  (`schedule.test.mjs`).
- **A bid account's daily allowance counted refusals.** It's now taken only when the call is sent, so a refused or
  failed send never uses up a real bidder's allowance.

## 5. Runs

End-to-end runs with the exact rules the keeper runs (the sale check from `sales.mjs` wired in), Dec 12, all real
proofs:

| Run | What it covers | Result |
|---|---|---|
| `baseline-launch.mjs` (testnet fork) | a premium launch, a holder's private bid through the relay, the keeper's reveal, settle and admit, the claim, a sale through the router | 22 of 22, 260 s |
| `baseline-govern.mjs` (testnet fork) | propose, seed the decision deposit, vote, holder rewards, release, all through the relay | 11 of 11, 87 s |
| `baseline-links.mjs` (testnet fork) | payment links made and claimed through the relay | 8 of 8, 77 s |
| `baseline-mcp.mjs` (testnet fork) | the MCP tools: shield, swap, send, links, requests | passed, 196 s (after the price-impact limit was removed, see below) |
| `mainnet-baseline-flows.mjs` (mainnet fork) | shield, send, staged cash out, $CLOAK buy and sell, receive, both old-vault moves, premium holder bid, a 6-order batch round, governance, the buyback | 29 of 29, 553 s |

The MCP run first failed on the SDK's 30% price-impact limit, refusing a swap into testnet's thin tCLOAK pool: the
kind of wall this audit is about. Bob's call (Dec 12): price impact is shown, not enforced. The site warns above 5% and
asks for a tick above 30%; the SDK and MCP have no limit unless a caller sets one.

Live testnet, through the live keeper on Render (`cloak-testnet-keeper`, code at 5fb058f, keeper wallet
0x04B6…B474), Dec 12:

| Run | What it covers | Result |
|---|---|---|
| `live-drop.mjs` (live testnet) | a premium drop (0x9e37…443d), a holder's private bid relayed by the keeper (sale check and unspent-note rule), the keeper's drand reveal and settle, the winning bid finished through the relay's `ownerCall` (the NFT claim whose gas cap was removed), the refund back as a private note, the holder's tCLOAK untouched | 11 of 11, 607 s |

The two earlier tries stopped in the test's own setup (Alice's notes were split too small, then her top-up was short
of a post-quantum shield's gas), before any request reached the keeper. Neither was a relay rule.

## 6. Known and left open: the relay's gas budget can be burned (outside review, third pass)

Removing the gas caps (section 3) let one heavy call through: someone runs one of Cloak's auctions of existing NFTs
with an NFT contract that wastes gas when moved, bids on it, then has the relay send claim calls of about 26M gas, 40 a
day per bid. The relay's 1 HYPE an hour budget bounds it (about 24 HYPE a day), and real users are told "try again
later or send it yourself" while it lasts. No user money is at risk.

Left open on Bob's call (Dec 12): an edge case nobody has met. The fix, ready when one is seen: a 3M gas limit on the
relay's owner calls and refund exits only, none on the calls that check proofs (`place`, `finish`), and "send it
yourself" for a call over it. Tracked in `docs/OPEN-PROBLEMS.md`.
