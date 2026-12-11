# Security

Cloak v2 runs on Elysium **mainnet** (chain `99901`, public since Nov 16, 2026), with a testnet copy on chain `99801`, on
top of Gloam's shielded vault. It is beta software. Gloam's vault has its own audit (Kann). **Cloak's own contracts
around it are not externally audited yet**, so mainnet runs with deposit caps that stay on until an external audit of
Cloak's contracts is done.

**The post-quantum baseline.** Since Dec 11 testnet runs Cloak's post-quantum baseline: every vault checks Gloam's
post-quantum proofs, and the contracts have their plain names (CloakRouter, CloakBatcher, CloakBids, CloakReceive in place
of CloakRouterV4 and V5, CloakGloamBatcherV4, CloakGloamBids, CloakGloamReceive). Mainnet moves to it at the
post-quantum switch (`docs/MAINNET-LAUNCH.md`); until then mainnet runs the earlier contracts named below. Its review:
[`docs/SECURITY-REVIEW-DEC11.md`](docs/SECURITY-REVIEW-DEC11.md). The review log below keeps each report as it was
written, under the names of its day.

Cloak v1 (its own vaults and circuits) lives in its own repository with its own `SECURITY.md` and review history.

## Reporting a vulnerability

Please report it privately. Don't open a public issue until a fix ships.

- **Where:** DM [@cloakonelysium](https://x.com/cloakonelysium) on X, or a private security advisory on this repository.
- **What helps:** the affected contract, page or endpoint, exact steps or a proof of concept (a forge test or a local
  anvil run is ideal), and the impact you saw.
- **In scope:** `contracts/src` (launches), `contracts-gloam/src` (the launch vault and escrows), `contracts-v4/src`
  (the v4 hook and market), the SDK, the keeper and relay, and the site.
- **Out of scope here:** Gloam's own vault, circuits and keys (`vendor/gloam`). Report those to Gloam.
- **Please don't** degrade the service for others, touch other people's funds or notes, or use social engineering.
- **What to expect:** a reply within 3 days, updates as we fix it, and credit once it ships if you'd like.

## What nobody can do

- **No Cloak function moves user funds.** A note leaves a vault only with its owner's zero-knowledge proof, made with
  Gloam's circuits. Auction money only goes to bidders, the creator and the fee recipient.
- **Nothing expires.** Won tokens, refunds and a creator's raise wait in the auction until their owner takes them.
- **The relay can't steal from, alter or redirect a transaction.** Every field is bound by the proof, and each escrow
  address is made from the whole action. It can only refuse or delay one.
- **The launch vault's owner is Gloam's `VaultOwnerGuard`.** Its launch pauser can only stop new admissions.
- **`CloakConfig` holds the launch rules** (launch fee, bid caps). Loosening one waits a public 3-day timelock once setup
  ends. Tightening one is instant.

## Review log

**Dec 11, 2026, the post-quantum baseline** ([`docs/SECURITY-REVIEW-DEC11.md`](docs/SECURITY-REVIEW-DEC11.md)). The
baseline's contracts as deployed on testnet and rehearsed on a mainnet fork, the D-17 governor's HYPE, the keeper's relay
endpoint, the SDK's move and link paths, the MCP server and the mainnet deploy script. Five found and fixed: the relay's
64 KB body limit stopped every post-quantum spend; link and MCP accounts proved with the wrong system; moves assumed one
destination vault; split pieces could come out equal. Checked live on testnet through the live keeper, and every flow on a
mainnet fork with real post-quantum proofs, 29 of 29.

**Nov 6, 2026, KupiaSec (external report, on v1's batcher).** In a quiet round the average price could cover only a
few seconds, so a price held that long could set the crossing price. v2's batchers (`CloakGloamBatcher`,
`CloakGloamBatcherV4`) were written after the report with the fix built in:

- a round settles only once its average covers **a full round** from its first order (`settleOpens`);
- the average must also sit within the slippage bound of a **time-weighted price from before the round**, so pinning
  the opening spot doesn't help;
- the pool must be within **0.5%** of the average when the net trades, and the net trade within the impact cap, or the
  round is refunded rather than crossed at a band's edge.

Tests in `contracts-gloam/test/CloakBatcherRounds.t.sol` (on CloakBatcher): `test_the_average_always_covers_a_whole_round`,
`test_a_push_in_the_first_orders_block_doesnt_pin_the_price`, `test_a_push_in_the_settling_transaction_doesnt_set_the_price`,
`test_a_big_move_held_through_the_round_is_refunded` and `test_a_small_move_held_through_the_round_sets_the_price`.
v1's batchers got the matching fix in v1's repository.

**Nov 7 and 8, 2026, two outside reviews.** Every finding fixed or decided, finding by finding, in
[Findings in detail](#findings-in-detail).

**Nov 9, 2026, stress test.** An overnight stress test of the contracts, the relay and the site, on testnet. Every finding was fixed or decided; the open decisions are in [`docs/ROADMAP.md`](docs/ROADMAP.md).

**Nov 10, 2026, code review.**
- **R-01 (Medium), fixed.** A batch order whose spend lands alone could be blocked for good by a stranger topping up its public escrow (1 wei with no vault fee). The order now counts at most its size. Tests: `test_R01_a_topped_up_escrow_still_places`, `test_R01_one_wei_with_no_vault_fee` (both fail on the old code).
- **R-02 (Low), fixed.** A creator contract that refuses HYPE could block Cloak's 20% of its pool's fees. The hook now pays the creator separately, and holds what a creator refuses for it to claim elsewhere (`claimHeldFees`). Tests: `test_R02_*`.
- **R-03 (Low), fixed.** Copies of one escrow call sent to the relay together all passed simulation and burned gas. The relay now locks each escrow call while it's in flight (end to end: part 3).
- **R-04 and R-05 (Low): no change.** The uint128 casts in batch settlement are bounded by the 4% side cap and the token's supply. An escrow can't be opened without its order being recorded in the same transaction.
- `CloakGraduation`, which had R-01's flaw too, was removed for the beta.

## Acknowledgements

Thank you to the people who reviewed Cloak's code on their own time and reported what they found privately.

- **Proovant ([@proovant_ai](https://x.com/proovant_ai))**, run by Haider Ali, did an independent AI-assisted security
  review of Cloak v1's contracts (Nov 7, 2026), with Foundry proofs of concept for each finding. This was not an audit,
  and it covered v1, not v2's code on Gloam's vault. The launch and drop contracts it reviewed are the same in v2. A
  recheck of our fixes found that a reveal window could still be one second long, which is now fixed with a 5-minute
  minimum. Findings CL-01 to CL-09 and A-1 to A-3 are in [Findings in detail](#findings-in-detail).
- **Shieldify Security ([@shieldifysec](https://x.com/shieldifysec))** reported findings on the auction's sealed bids
  and the batcher's price window (Nov 8, 2026). This was not an audit. Both findings led to fixes, described in Report 2
  of [Findings in detail](#findings-in-detail).

## Known issues (accepted or mitigated)

Open findings we have decided to live with for now, each with its rating and why it can wait. None of them can take
anyone's funds. They are fixed when the contract they live in is next replaced for another reason, not on their own.

| ID | Rating | Where it stands | Why it can wait |
|---|---|---|---|
| W-01 | High (rated), unlikely today | Accepted for the beta | One bidder with about 10,000 HYPE across many wallets can fill a launch's cap at the creator's minimum price and lock others out. They still pay at least that minimum, and their extra deposit comes back. It exists only while the beta caps do. Fix when the caps lift: count each bid's cost toward the cap, or drop the per-launch total. |
| W-03 | Low | Mitigated | A bidder could post a sealed bid that never opens and keep the option to withhold it. Every unopened bid loses at least 20%, burned, which prices the trick out of almost every sale (Report 2 below). The full fix checks at reveal that each bid opens (EIP-2537, live on Elysium). |
| E-1 | Low | Mostly fixed (CL-01) | Bidders can't steer the NFT drops' tie draw. Only Elysium's single block producer could, in theory (details below). Full fix: seed from a drand round. Until then, don't run drops where a tie decides something valuable. |
| E-2 | Informational | Harmless | A block-number check in `CloakConfig._register()` never fires. The registry it guards is empty on mainnet (details below). |

Details of W-01 are in `docs/WHITEPAPER.md`, section 13.

## Elysium (ArbOS) findings, Nov 14

From Parapet Labs' article "Elysium security: ArbOS, HyperEVM, HyperCore" (parapetlabs.net, Nov 7), checked against our
contracts and measured on chain on Nov 14. E-1 and E-2 are open and accepted (Known issues above); E-3 and E-4 need nothing.

Measured: inside a contract on Elysium, `block.number` is HyperEVM's block number, not Elysium's. On mainnet it read
51,219,671 while Elysium was at block 6,310,176 (testnet: 69,576,909 against 28,648,868), and it stayed the same across
about 12 Elysium blocks. `ArbSys(address(100)).arbBlockNumber()` returns Elysium's own number. Our tests and fork
rehearsals run on anvil, where `block.number` is the chain's own number, so they don't show this. The only uses of
`block.number`, `blockhash` or `prevrandao` in deployed contracts are the three below; Gloam's contracts use none.

- **E-1 (Low): the NFT drops' tie draw seeds from `blockhash`.** `CloakDrop._drawSeed()` and `CloakEscrowDrop`'s
  (the tie draw, and the token rotation in escrow drops) mix the bidders' salts with `blockhash(seedBlock)`, where
  `seedBlock` is the HyperEVM block after settlement. On ArbOS that hash is pseudo-random and produced by Elysium's single
  sequencer, so the sequencer could in principle steer which tied bidder wins (or which token each winner gets).
  Bidders can't: their salts are sealed until they open, and the block comes after every bid is open. Rated Low: only
  the chain's operator (Kinetiq, through Conduit) builds blocks, so nobody outside can influence that hash without
  compromising Elysium's sequencer itself, and ties only matter when a drop is oversubscribed at its clearing price. Also: once the seed block's hash exists, anyone can compute the result before drawing; if nobody draws
  within 256 HyperEVM blocks (minutes) it is re-drawn from a new block, so a tied bidder could only re-roll it by keeping
  everyone else, the keeper included, from drawing. The keeper draws within seconds.
  **Full fix (whenever the drop factory is next replaced, not urgent):** seed from a drand round after the reveal deadline, as the launches' time-lock already
  does (planned since CL-01, see Findings in detail). **Until then:** don't run drops where a tie decides something
  valuable, or say so on the drop, if we want to remove even the operator's theoretical influence.
- **E-2 (Low, informational): `CloakConfig._register()` compares a start block with `block.number`.** Start blocks are
  Elysium's numbers and `block.number` is HyperEVM's, which is far larger on both networks, so the check
  `startBlock > block.number` never fires: it can't block a real registration, it just checks nothing. The registry is
  a Cloak v1 feature and is empty on v2's mainnet config. **Fix (whenever the config is next replaced):** compare with `ArbSys.arbBlockNumber()`,
  or drop the check.
- **E-3 (none): how Elysium orders transactions.** Measured on mainnet on Nov 29: first come, first served (in 40
  recent blocks, none had its transactions sorted by priority fee), as Report 2.1 below said, not by priority fee
  as the article said. Sealed bids are safe either way, and settling, revealing and batch rounds give the same result
  whoever calls first.
- **E-4 (none): timestamps.** Blocks come about every 0.1 to 0.3 s and several share one `block.timestamp`. Every window
  we use (bidding, reveals, the 3-day timelocks, rounds, the time-weighted price) is seconds to days, so nothing
  changes. Rule for new code: never assume the timestamp or `block.number` moves with every block.
- **Later:** before using HyperCore's price precompile (mentioned on the Elysium hooks form), treat its data as the
  sequencer's word: enforce a maximum age and guard against thin order books. Test ArbOS-specific behaviour on Elysium
  itself (or its exact ArbOS version), not only on anvil forks.

## Audit scope for mainnet

Cloak's code only (Gloam's vault and circuits are audited separately). Counted without comments, tests or interfaces:

| Part | Contracts | Lines |
|---|---|---|
| Launches | CloakConfig, CloakFactory, CloakAuction, CloakToken, CloakVesting | about 950 |
| Uniswap v4 | CloakV4Hook, CloakV4Market | about 420 |
| NFT drops | CloakDrop and CloakDropFactory (sealed NFT drops), CloakEscrowDrop and CloakEscrowDropFactory (sealed auctions of NFTs that already exist), CloakSpotBook (whitelist spot sales on drops) | about 1,180 |
| On Gloam's vault | CloakLaunchVault (our one addition to Gloam's vault code: launch admission from listed factories), CloakEcosystemVault (outside tokens: Gloam's vault code plus fixed listing checks), CloakLaunchpadCheck, CloakSwapBase and CloakSwapV4, CloakRouter with CloakRoutePools, CloakRouterSettings and CloakQuoter (buys and sells across the vaults, and Cloak's trade fee on sales), CloakTradeFee (the rate and treasury, timelocked), CloakBatcherBase and CloakBatcher, CloakBids, CloakReceive, CloakFundsGate, CloakReceiptCheck, CloakBuyback, CloakGovernor, CloakDelayed, CloakWHYPE (the routers' fixed WHYPE, a WETH9 port). The post-quantum baseline's names; mainnet runs the earlier ones until the switch | the baseline's sources in `contracts-gloam/src` |
| Deployment and roles | `deploy-baseline-mainnet.mjs` (mainnet) and `deploy-baseline.mjs` (testnet), the guard, pauser and Safe handover | included |
| **Total** | | **about 4,450** before the baseline; recounted on the commit the audit freezes |

Not shipped to mainnet, so not in scope: the Uniswap V2 path (`CloakPair`, `CloakSeeder`, `CloakV2Market`,
`CloakFeeLocker`, `CloakV2PairSwap`) and `TestToken`.

## Findings in detail

Every finding from the outside reviews, and what was done about each. The review log above is the summary.

### Report 1: Haider Ali's AI-assisted review (Nov 7)

All 12 findings were handled in Cloak v1 on Nov 7 (v1's `SECURITY.md`). The contracts they touch are **byte-identical in this repo** (`contracts/src`, checked file by file against v1's `main`), and v1's regression suite passes here (274 of 274). What each one means for v2, which runs on Gloam's vault:

| ID | v1 outcome (same code here) | On v2's Gloam path |
|---|---|---|
| CL-01 drop tie lottery steerable | Fixed: the draw also takes the hash of the block after settlement, which nobody knows while bids can still be opened | Same drops. Residual: Elysium's single sequencer could in principle grind that hash. Bidders can't. A drand round after the reveal deadline would remove even that, so we propose it for the next drop factory. |
| CL-02 dust bid sets an undersubscribed price | By design: the uniform-price rule, in RULES.md, and the creator sets the minimum price | Same. Report 2 raises the same last-look, and the keeper now publishes unopenable bids. **Decision for Bob:** a notional floor per tick, as the reviewer suggests, would close it in the next factory. |
| CL-03 one actor fills the deposit cap | Accepted: the caps are temporary until the audit | Same for launches. Also check v2's own caps: the launch vault's HYPE total (1,000 on testnet) and Gloam's 25,000 USDC can be filled the same way. That only blocks new deposits and moves nobody's money. |
| CL-04 creator shill ladder | Mitigated: unopened drop bids lose 25% (was 10%) | Same drops |
| CL-05 `createPool` locks a token out of the shared vault | Fixed (`CloakVaults` refuses Uniswap launches) | Cloak's own vaults only. The v2 analogue, `CloakLaunchVault.admitLaunch`, is permissionless and one-shot, gives every factory launch the same fixed caps, and has no second path to lock a token out. |
| CL-06 one huge order stops a batch round | Fixed in v1's batchers (each side at most 4% of depth) | **Was present in v2's Gloam batcher. Fixed now:** `CloakGloamBatcherBase.MAX_SIDE_BPS = 400` (`RoundFull`). The SDK sizes orders to the room left (`batchRoom`) and keeps the rest in the balance. Tests: `test_CL06_a_whale_order_cant_stop_the_round`, and a full side still settles inside the 5% impact cap. On a fork, a 0.3 HYPE buy against a 0.43 HYPE pool went in as 0.017 and settled. |
| CL-07 no minimum naming window | Fixed: at least one day | Same spot book |
| CL-08 v4 sell proceeds refused by `PrivateRouter` | Fixed | Cloak's own router only. v2's `CloakLaunchSwapV4` takes HYPE from the PoolManager during its own swap, tested on the real PoolManager. |
| CL-09 withdraw fee skipped via the relayer fee | Fixed (the relayer fee pays the same protocol fee) | Cloak's own vaults only. Gloam's proofs carry no relayer fee, and their vault charges every cash out. |
| A-1 WHYPE donation forces the V2 fallback | Documented (testnet only; mainnet launches use the v4 hook) | n/a: v2 trades v4 launches |
| A-2 dirty `ownerOf` bricks escrow claims | Fixed (whole word compared) | Same |
| A-3 escrow rotation steerable | Fixed as CL-01 | Same |

**Not covered by the review, and still open for v2:**
- The reviewer didn't check the compiled circuits against the verifying keys. For v2 this is Gloam's circuits and final keys, covered by Gloam's own process and their `CheckCeremonyKeys`.
- Our escrows and `CloakLaunchVault` weren't in scope. They go to Gloam's partner-escrow review and an outside review.

### Report 2: the auction's sealed bids, and the batcher's price window

#### 2.1 `CloakAuction`: nothing checks that a sealed bid's ciphertext opens to its commitment

**Valid. Partly by design, now made visible.**
- The chain can't check a drand timelock ciphertext. It's BLS12-381 identity-based encryption, and verifying an opening needs BLS12-381 pairings. The EVM only has those with EIP-2537, and Elysium hasn't confirmed it has them.
- So a bidder can commit junk and keep the choice of revealing their own preimage until the end of the reveal window, after every other reveal has landed.
- **What prices that option:** an unrevealed bid loses its no-reveal penalty, burned. The minimum was 10% then and is 20% on the mainnet factory (`MIN_NO_REVEAL_PENALTY_BPS`, which a creator can't go under), and a creator can set up to 50%.
- **Where it matters:**
  - In an undersubscribed launch, a low bid revealed honestly lowers the price for everyone anyway, so withholding adds no power there.
  - The real abuse is visible deposits as fake demand during bidding, then withheld. That costs the penalty on the whole deposit.
- **Done now:** the keeper's reveal pass already found these bids ("cannot unseal") but only logged them. `revealAll` now returns them (`unopenable`), and the keeper publishes them at `GET /unopenable?auction=0x…` from the moment the drand round passes. A launch page can then show "N sealed bids can't be opened by the beacon, only their bidders can reveal them", while the reveal window is still open.
- **Proposed for the next factory (Cloak v1's repo, not changed here):**
  1. A higher default no-reveal penalty for new launches (for example 25%).
  2. Check whether Elysium has EIP-2537 (**it does**, checked on mainnet on Nov 29). With it, a reveal can carry the drand signature for its round, and the contract can check that the ciphertext opens to the commitment. A commit that doesn't open then can't be revealed at all, which removes the option.
- **Who orders transactions on Elysium:** it's an Arbitrum Orbit chain with a single sequencer, run through Conduit, that orders first come first served. There's no public mempool and no priority-fee auction. We still need to ask Kinetiq whether Timeboost (an express lane) is on.

#### 2.2 The batcher's price window: the first order sets `cumStart`/`spotStart`, and the window runs until whoever calls `settle`

**Valid, and worse in Cloak v2's batcher than in v1's. Fixed in v2.**

- **v1's `PrivateBatcher`:** it crosses at a time-weighted price from the first order to `settle`, clamped to ±2% of `spotStart`. `spotStart` is the instant spot when the first order landed, so pushing the pool in that block pins the clamp. The settler also picks when the window ends. This is held with v1's other batcher fixes (B1 and B3), unless the Gloam test is a no-go.
- **v2's `CloakGloamBatcherBase` before the fix:** it crossed at the **instant spot when `settle` was called** (anyone can call it), within ±2% of the same pinnable `spotStart`. One transaction could push the pool up to 2%, settle and push back.
- **v2 now (`contracts-gloam/src/CloakGloamBatcher.sol`):**
  1. Rounds cross at the market's **time-weighted average price**. It comes from Uniswap V2's cumulative prices or `CloakV4Hook`'s accumulator, both of which count a price only for the time it was held. It runs from the round's first order to settlement.
  2. The window always covers **at least one whole round** (`settleOpens`). A last-second first order can't shrink it to a moment.
  3. A round can settle only within `refundAfter` of that, then only be cancelled (`TooLate`). So the settler can't stretch the window indefinitely.
  4. The pool must be within `maxSlippageBps` of the average when the net trades (`Slipped`), and the net trade within 5% of it (`Impact`).
  5. `spotStart` is no longer priced on. A push in the first order's block counts for no time.
- **Tests:**
  - `contracts-gloam`, 121 of 121, with 4 new tests: a 1.5% push in the settling transaction doesn't set the price; a push in the first order's block doesn't pin it; a real move held through the round does set it; the window always covers a whole round. Plus the earlier 10% push refused, then cancelled, with `TooLate` after the window.
  - `contracts-v4`, 65 of 65.
  - The fork run on real launches (`part14-batch-v4.mjs`) and parts 5, 7 and 16 passed (retired since: `e2e-gloam/RETIRED.md`; today's batch tests are `contracts-gloam/test/CloakBatcherRounds.t.sol` and the mainnet fork run).
- **One effect to know:** on a thin pool, a round that lands right after another round's net trade waits until its own average catches up with the new pool price. The keeper retries every tick, so it can take a few minutes, or the round is refunded after `refundAfter`.

### Follow-ups after the replies (Nov 8)

- **Haider's recheck of f15fe8a: a 1-second reveal window is still allowed.** With a 25% penalty, an honest bidder could lose a quarter of their deposit just for lack of time to be revealed. **Fixed:**
  - `CloakAuction`, `CloakDrop` and `CloakEscrowDrop` require `MIN_REVEAL_WINDOW` (5 minutes) between the end of bidding and the end of reveals.
  - `REVEAL_MARGIN` between the drand round and the end of reveals goes from 30 seconds to 2 minutes.
  - The SDK refuses a shorter window before sending (`MIN_REVEAL_SECS`), drops pad to it, and the site's create form and Quick preset now start at 5 minutes.
  - Regression tests `test_haider_revealWindowTooShortIsRefused` (auction and drop). v1's suite is at 277 of 277 here.
  - These are v1's contracts, so a patch (`v1-min-reveal-window.patch`, kept outside this repository) carries the change for v1's repo. It applies cleanly to v1's `main` (`git apply`).
- **Promised to Ghost: unopenable bids on the launch page.** Done. During the reveal window, the launch page shows how many sealed bids the time-lock key couldn't open and their total deposit, from the keeper's `GET /unopenable`, refreshed every 20 seconds.
- **Promised to Ghost: the batcher fix "into the mainnet contracts".** Done for v2's batcher (2.2 above). v1's `PrivateBatcher` and `SharedBatcher` still anchor the band to the first order's spot. That fix sits with the held v1 batcher work, waiting for Bob's call.

- **v1's batchers (report 2.2), done as a patch.** The band around the opening spot now **refuses** (and the round is refunded) instead of clamping, so a pinned opening spot can't pull an honest average. A settling deadline (`TooLate`) stops the settler from stretching the window. KupiaSec's held-price case stays covered: it's refunded, not crossed. Regression tests `test_ghost_*`, 287 of 287. The patch `v1-batcher-band-and-deadline.patch` (kept outside this repository) applies cleanly to v1's `main`. v2's Gloam batcher got the same band, and the live one was redeployed (`0x77a5…ea1b`).

### Report 3: the GLOAK audit (Nov 13)

An audit of the GLOAK experiment (the token, the door, the router's v4 venue and the market adapter), with two PoCs.
GLOAK wasn't launched on any network yet, so every fix went in before launch. Tests: `contracts-v4/test/GloakExperiment.t.sol`
(14 new, both PoCs among them), the 2 Gloam fork tests, and part 23 on a mainnet fork.

| # | Finding | Verdict | What changed |
|---|---|---|---|
| 1 | Pools with no hook, plus v4 claims, give a public market without the surcharge (PoC) | Real | `CloakLaunchSwapV4.poolAllowed`: the door's token (read hook → factory → token deployer → `doorToken`, as the hook reads it) is allowed only in Cloak's hooked pool. Other tokens keep hookless pools. |
| 2 | Front-running a private sell's withdrawal burns 10% of it (PoC) | Real (griefing, no profit; hard on Elysium, which has no public mempool) | The surcharge is owed to the withdrawal's recipient in storage, not only for its transaction. The escrow's later hand-off (the swap itself, which accepts a spend sent alone, or the rescue) still passes it on to the router. A zero-value transfer never settles it. A recipient's other moves burn it; `releaseOwed` burns it after 14 days. |
| 3 | The admin is one key with irreversible powers | Known, by design for now | No code change. Multisig on the roadmap; `endSetup()` in the same session as the adapter approval. |
| 4 | The 3-day queue is weaker than it reads | Valid | Queued roles expire 14 days after they become due; the account's code hash is pinned at queue time and checked when applied; Feed/Swap are checked at queue time too and refused to EIP-7702 delegated wallets. |
| 5 | Public buys through the market adapter once it has Swap; `minOut` checked before the cut | Real | The adapter serves only callers a gated token lets swap (`canSwap(msg.sender)`); batch rounds are born with Swap. `minOut` and the event use what reaches `to`. Plain launches unchanged. |
| 6a | Zero-value `transferFrom` can push a held surcharge to a Payee | Valid | A zero-value transfer never refunds or releases. |
| 6b | `meter()` breaks if the token's own address gets a role | Valid | The token's own address can't get a role. |
| 6c | Transfers under 10 wei pay nothing | Unattainable (gas costs more) | None. |
| 6d | 0x…dEaD stays in `totalSupply` | By design | None; the meter reports it apart. |
| 6e | A creator allocation would give the factory roles | Checked | GLOAK's door call passes 0. |
| A | The door doesn't check its factory or maker | Low (owner key only, once) | `useDoor` requires `factory.vestingDeployer() == this` and `maker.door() == this`. Catches mistakes; a stolen key is answered by using the door right after deploy. |
| B | No revealed bid sends the whole supply to the creator, tax-free | Real, unlikely | A failed launch of the door's token burns its supply to 0x…dEaD (plain launches unchanged), and GLOAK's reveal window is 6 hours, not 30 minutes. |

Redeploys: the auction and token deployer changed (a new factory, hook and config), and the router and adapter changed
(a new partner deploy). On testnet, from the main testnet wallet; mainnet was then deployed with the fixes in (Nov 13).
