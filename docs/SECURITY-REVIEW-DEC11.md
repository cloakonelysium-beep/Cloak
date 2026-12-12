# Security review: the post-quantum baseline, Dec 11

What changed since the last written review (`docs/token/SECURITY-REVIEW.md`), read and tested on Dec 11: the
baseline's contracts as deployed on testnet and rehearsed on a mainnet fork, the D-17 governor (lockers earn HYPE),
the keeper's relay endpoint, the SDK's move and link paths, the MCP server, and the mainnet deploy script.

How it was checked: the code read line by line where money moves; contracts-gloam 235 tests plus the governor's 41 and
its invariants (64 runs, depth 500); SDK 104, MCP 7, keeper 19; live testnet runs through the live keeper (links,
trades, a premium launch and drop with private holder bids, the governor's whole cycle, a 5-account post-quantum
stress run); and a mainnet fork with Gloam's live post-quantum vault, 29 checks (`e2e-gloam/mainnet-baseline-flows.mjs`).

## Found and fixed

| # | Where | What was wrong | Impact | Fixed |
|---|---|---|---|---|
| 1 | Keeper, `/gloam/relay` | The endpoint cut request bodies at 64 KB. A post-quantum spend carries about 152 KB of proof (twice that in hex), so every one got a 502 | Live testnet: every private trade, cash out and link claim through the site failed | `f4a8077`, live and checked (a 300 KB body reaches the relay's checks, 1.4 MB gets 413). `/schedule` raised the same way |
| 2 | Site, payment links | Link accounts proved with Groth16 and didn't mark the vault post-quantum | Creating or claiming a link on the baseline failed | `6af76b7`, checked on a fork and live (8 of 8) |
| 3 | MCP server | Built its config field by field from the old record, always with Groth16 provers; no $CLOAK asset; `admitLaunch` with the old signature; withdrawals not stopped at the new router, proof stage, move routers or legacy vaults | Agents couldn't use the baseline; a withdrawal could be sent where money would stop | `6af76b7`, `8ae22d7`, 23 checks on a fork |
| 4 | SDK, `moveToPostQuantum` | Assumed every move lands in Gloam's vault | On mainnet, the move out of Cloak's old launch vault would have been refused | `a6942fc`: each legacy vault names its move router and the move lands where the router says. Checked on the mainnet fork (ECASH, 5 of 5) |
| 5 | SDK, `splitAmount` | Two rounded pieces of a split withdrawal could come out equal | A split could look less spread than promised | `7b3bcde`, with a test of 500 splits |

## Looked at, no change needed

**The governor's HYPE (D-17).**
- Every change to what an action holds settles that action first: `_take` sets a new action's index after a count,
  and `_gather`, `_exit`, `_burnDeposit`, `_forfeit` and `release` call `_settle` before the amount moves.
- `hypeCounted` falls by exactly what's paid. A refused exit payment is put back, and the invariant run checks the
  balance against what was counted and paid.
- An exit pays HYPE to the address the owner key signed, with a plain call, under the contract's reentrancy lock. An
  address that refuses HYPE leaves it owed, and a later release pays it as notes.
- HYPE that arrives while nothing is locked waits and goes to the next lockers. On mainnet the governor only earns
  $CLOAK's holder rewards on $CLOAK it holds, so with nothing locked nothing accrues from $CLOAK; only HYPE sent to it
  directly would wait. Accepted.
- An action's share under 0.0001 HYPE stays owed rather than paying for a note of its own. By design (`GOV_MIN_HYPE_NOTE`).

**The relay's new limit.** A body can now be about 1.3 MB, at most 20 requests a minute per address, and each call is
checked against the relay's own 600 KB call limit before anything is sent. Accepted.

**The mainnet deploy script.**
- It refuses a real run without `CLOAK_MAINNET_GO=1` and the deploy wallet's key.
- It stops if the launch vault would land anywhere but the address the holder gate was made for.
- The owner wallet accepts each ownership itself.
- The deploy wallet ends with no role.

**Vault code on mainnet.** The mainnet deploy uses the same compiled launch and ecosystem vault code as testnet's live
vaults (byte for byte apart from the addresses fixed at deploy), not today's mainnet vaults. Today's mainnet vaults
lack the new admission and listing rules (21 and 6 functions) and are only kept for moving out.

## For launch day (not code)

- **Gloam's post-quantum vault caps on mainnet (read Dec 11).** These limit what all of Cloak's users together can
  hold privately there:

  | Asset | Per deposit | Total |
  |---|---|---|
  | HYPE | 12 | 600 |
  | $CLOAK | 10M | 100M |
  | USDC | 500 | 25,000 |
  | KNTQ | 1,400 | 70,000 |

  It reads 0 deposited so far. If Cloak's users are expected to pass these, ask Gloam to raise them.
- **Relay budget.** At mainnet's 0.5 gwei the relay pays about 0.004 to 0.007 HYPE a private action, and a batch sale
  of 6 orders about 0.026 HYPE. The keeper's hourly budget and balance should be set for that.
- **Moves.** Only ECASH (about 10) sits in Cloak's old launch vault, and the old ecosystem vault is empty. Gloam's old
  vault holds about 4.7 HYPE of deposits.
- **Process.** A live test lost 0.015 testnet HYPE when its throwaway key was kept in memory only. Every live script
  now writes its keys before funding.

## Known and deferred (second outside pass, Dec 12)

Found by the outside reviewers, confirmed, and left as they are on Bob's call (Dec 12): nobody has met them. Fixed
when someone reports one.

| Their ID | What happens | Where |
|---|---|---|
| Amounts with a space or apostrophe | A space or `'` inside a typed amount is deleted, not refused: "0 5" reads as 5, "1'5" as 15. Commas are handled (S-15). The confirm button names the amount it read, on Shield, Send and Withdraw | `typedDecimal`, `packages/sdk/src/private/links.ts` |
| Payment link amounts with a space | A link whose amount carries an encoded space (`1%C2%A0000`, `1%205`) reads it as 1000 or 15. Links Cloak makes never contain one | `parseRequestLink`, the same file |

The reviewers' regression for both is `audit/poc/regression/comma-amount.regression.ts` (15 of 18 hold; these 3 open).

Also recorded and left for later (Bob, Dec 12):

- **Lost-records refunds aren't searched for yet (S-2 follow-up).** Since Dec 12 each bid's and governance action's
  fallback goes to a receive address made from the account's seed and the auction or proposal, and the SDK can collect
  them (`GloamPrivate.collectFallbacks`). The app doesn't call it yet, so after a device loses its records and a bid
  times out, the refund sits safely at that address until it's collected. Bids on the same auction share one fallback.
  An NFT sent to a fallback needs the receive box's `sweep`, which the relay no longer sends: the owner sends it from
  any wallet. Planned for the first week after launch.
- **A sign-in message that names the site (S-6, the reviewers' suggestion).** The private account comes from one wallet
  signature that names no website, so a fake site could ask for the same one. A Sign-In With Ethereum message naming
  oncloak.xyz would make MetaMask, Rabby and Coinbase Wallet warn on any other site. Changing the message changes every
  account's keys, so every user would move their balance to the new account (like the post-quantum move). Not for
  launch. Worth planning before the user base grows.

