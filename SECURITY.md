# Security

Cloak v2 runs on Elysium **mainnet** (chain `99901`, public since Nov 16, 2026), with a testnet copy on chain `99801`, on
top of Gloam's shielded vault. It is beta software. Gloam's vault has its own audit (Kann). **Cloak's own contracts
around it were audited by [Shieldara](https://shieldara.xyz) and reviewed by [Phage Security](https://phagesecurity.com) in December 2026.** The fixes are live
and Shieldara confirmed them. Newer code hasn't been audited, so mainnet runs with deposit caps.

**The post-quantum baseline.** Since Dec 11 testnet runs Cloak's post-quantum baseline: every vault checks Gloam's
post-quantum proofs, and the contracts have their plain names (CloakRouter, CloakBatcher, CloakBids, CloakReceive in place
of CloakRouterV4 and V5, CloakGloamBatcherV4, CloakGloamBids, CloakGloamReceive). Mainnet moves to it at the
post-quantum switch (`docs/MAINNET-LAUNCH.md`); until then mainnet runs the earlier contracts named below. The review
log below keeps each report as it was written, under the names of its day.

Cloak v1 (its own vaults and circuits) lives in its own repository with its own `SECURITY.md` and review history.

## Reporting a vulnerability

Please report it privately. Don't open a public issue until a fix ships.

- **Where:** email [team@oncloak.xyz](mailto:team@oncloak.xyz), DM [@cloakonelysium](https://x.com/cloakonelysium) on X, or a private security advisory on this repository.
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

**Dec 11 and 12, 2026, the post-quantum baseline and a final sweep.** The
baseline's contracts as deployed on testnet and rehearsed on a mainnet fork, the D-17 governor's HYPE, the keeper's relay
endpoint, the SDK's move and link paths, the MCP server and the mainnet deploy script. Five found and fixed: the relay's
64 KB body limit stopped every post-quantum spend; link and MCP accounts proved with the wrong system; moves assumed one
destination vault; split pieces could come out equal. Checked live on testnet through the live keeper, and every flow on a
mainnet fork with real post-quantum proofs, 29 of 29. A final sweep before the code freeze by three reviewers new to
the code (contracts, off-chain code, and builds and tests) found no Critical, High or Medium issue in the contracts. The
off-chain findings it rated High or Medium were fixed before the freeze. Full reports are kept privately.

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

**Nov 7 and 8, 2026, two outside reviews.** Every finding fixed or decided. The detailed write-ups are kept privately.

**Nov 9, 2026, stress test.** An overnight stress test of the contracts, the relay and the site, on testnet. Every finding was fixed or decided.

**Nov 10, 2026, code review.**
- **R-01 (Medium), fixed.** A batch order whose spend lands alone could be blocked for good by a stranger topping up its public escrow (1 wei with no vault fee). The order now counts at most its size. Tests: `test_R01_a_topped_up_escrow_still_places`, `test_R01_one_wei_with_no_vault_fee` (both fail on the old code).
- **R-02 (Low), fixed.** A creator contract that refuses HYPE could block Cloak's 20% of its pool's fees. The hook now pays the creator separately, and holds what a creator refuses for it to claim elsewhere (`claimHeldFees`). Tests: `test_R02_*`.
- **R-03 (Low), fixed.** Copies of one escrow call sent to the relay together all passed simulation and burned gas. The relay now locks each escrow call while it's in flight (end to end: part 3).
- **R-04 and R-05 (Low): no change.** The uint128 casts in batch settlement are bounded by the 4% side cap and the token's supply. An escrow can't be opened without its order being recorded in the same transaction.
- `CloakGraduation`, which had R-01's flaw too, was removed for the beta.

**December 2026, two outside reviews of Cloak's own contracts**, both at commit `d429222`:
- **[Phage Security](https://phagesecurity.com)** ([@PhageSec](https://x.com/PhageSec)), led by its CEO Pyro ([@0x3b33](https://x.com/0x3b33)): AI hunter,
  with the findings reviewed manually by Pyro, Dec 13 to 15. 23 findings (8 High, 10 Medium, 5 Low, no Critical), each
  fixed or decided, and the fixes rechecked by Phage. The report covers the code before the fixes.
  [Report](apps/web/public/audits/cloak-phage-ai-security-review-2026-12-15.pdf).
- **[Shieldara](https://shieldara.xyz)** ([@shieldarasec](https://x.com/shieldarasec)): independent security review and external audit. 10 findings (3 High,
  2 Medium, 5 Low, no Critical), all fixed and confirmed in its fix review (commit `fa4b354`), with one case of L-04
  accepted. The fix review found one more, M-03 on Ramses launches. The code was changed after the report and the new
  contracts are on mainnet since Dec 23, but Shieldara hasn't checked that change, so the app keeps Ramses launches closed.
  [Report](apps/web/public/audits/cloak-shieldara-security-review-2026-12.pdf). `/security` shows each contract's status
  and what changed after its audit.

Mainnet runs the fixed contracts since Dec 23. Newer than both reviews: CloakRouter's trades of several notes and its swap
fee (`CloakRouter`, `CloakSwapBase`, `CloakRoutePools`).

## Acknowledgements

Thank you to the people who reviewed Cloak's code on their own time and reported what they found privately.

- **Proovant ([@proovant_ai](https://x.com/proovant_ai))**, run by Haider Ali, did an independent AI-assisted security
  review of Cloak v1's contracts (Nov 7, 2026), with Foundry proofs of concept for each finding. This was not an audit,
  and it covered v1, not v2's code on Gloam's vault. The launch and drop contracts it reviewed are the same in v2. A
  recheck of our fixes found that a reveal window could still be one second long, which is now fixed with a 5-minute
  minimum.
- **Shieldify Security ([@shieldifysec](https://x.com/shieldifysec))** reported findings on the auction's sealed bids
  and the batcher's price window (Nov 8, 2026). This was not an audit. Both findings led to fixes.

## Known issues and audit scope

Findings we have accepted for now are tracked privately, so this page doesn't hand anyone a
list to work from. None of them can take anyone's funds. Mainnet runs with deposit caps until the final
audit check is done. What the audit covers, file by file: [`docs/AUDIT-SCOPE.md`](docs/AUDIT-SCOPE.md).
