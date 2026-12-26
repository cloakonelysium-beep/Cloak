# Post-quantum migration: the builder's guide

Status: plan, Dec 9, 2026. Nothing in it is deployed. Owner: Bob. Branch: `postquantum`, merged into
`continuous-innovation`.

This is the one document that says what changes when Cloak moves to Gloam's post-quantum vaults, in what order, and
what "done" means for each step. Everything else (`docs/specs/POSTQUANTUM-CONTRACTS.md`, `POSTQUANTUM.md`,
the partner note) is detail behind it. When a step is done, tick it here in the same commit.

## The rules for this move

1. **Mainnet stays exactly as it is** until the whole new system has passed on testnet and Bob signs off.
2. **Testnet first, every time.** Nothing reaches mainnet that hasn't run on testnet with real proofs.
3. **Post-quantum on testnet through Cloak's own copy of Gloam's contracts** (Bob, Dec 11, replacing his Dec 9 "nothing
   post-quantum on testnet"). Gloam has no vault on Elysium testnet, so Cloak deploys Gloam's post-quantum stack there
   itself, byte for byte as Gloam has it on mainnet, the way Cloak copied Gloam's old vault for testnet before
   (section 12c). Everything post-quantum then runs on testnet with real waiting before mainnet. Mainnet forks are
   still used too, for what only exists on mainnet (section 12b) and to measure gas against Gloam's real vault.
4. **One baseline.** Every contract gets one plain name (no V2 to V5), is deployed once per network, and is
   source-verified on the explorer before it counts as live.
5. **Users' money is never stuck.** The old vaults stay open for withdrawals and moves for as long as Gloam keeps its
   old vault open. Only new deposits stop.
6. **The Volume page's numbers never go down.** Old contracts stay in its count, new ones are added, and moves aren't
   counted as new volume (the partner note, Volume page).
8. **Legacy or gone** (Bob, Dec 11). A contract is labelled legacy only while it's still needed or still holds money
   that has to move (or by our own call). Every other deprecated contract is removed completely: from the app, the
   site's pages (`/security`, Volume, docs pages) and the repo (sources, deployment records, SDK entries, scripts), so
   there's no overload of contracts and the audit stays small. When a legacy contract is empty and unneeded, it goes too.
   **On mainnet, nothing is deleted (Bob, Dec 12),** so the switch can be undone: each old contract keeps its record and
   is labelled legacy (still working, or still holding money) or retired (nothing uses it). The list and the reasons:
   `docs/MAINNET-CONTRACTS.md`. Testnet keeps the rule above.
9. Every new contract on testnet is source-verified on the explorer and added where it belongs (deployment record,
   SDK, `/security`) before it counts as live, as on mainnet.
10. Commits are NECOKIZZ's alone. No code is frozen until the audit freezes the baseline's commit.

## What Gloam changed (Dec 9)

| | Old (Groth16 on BN254) | New (post-quantum) |
|---|---|---|
| Gloam's Elysium vault | `0x89d3042390204f57b8b4F8949D3c2203E4002164` | `0x10c4b04c78c9d4713877f36f0ded13ac61f487e1` (deployed at block 20,559,329) |
| Vault code | ShieldPoolPayments | The same ShieldPoolPayments. Only the proof checks change |
| Proof checks | Groth16 verifiers | `PQInputCheck`, hash-based, no trusted setup |
| Gas to check one proof | about 0.3M | **6 to 9M**. Elysium's limit is 32M per transaction |
| Moving a note | | `GloamVaultMigrate` (move router `0xf693e718f0a5608b435a1de9f9935b728cdf7611`): old-vault unshield and new-vault `shieldBound` in one transaction. **The old vault's 0.5% cash-out fee is taken on the way out** |
| Deposits | Paused on Gloam's sites | Open |
| Gloam SDK | | **0.13.2 or later** (0.13.1 refused deposits to the new vault). Cloak is on 0.12.0 |
| Gloam's partner relay | | Serves only the new vault |
| Reviewed | Kann audit | Gloam's own threat model: the post-quantum verifiers and move routers **aren't reviewed yet** |

What it means for Cloak's contracts: their logic doesn't change. They're redeployed pointing at the new vault, except
Cloak's own two proof checks, which need new circuits (section 4), and every note spend now goes in parts (section 2b).

### What Gloam changed after that (Dec 10 and 11), read from Gloam's repository

| | What changed | What it means for Cloak |
|---|---|---|
| Proof size | A post-quantum cash-out or private-send proof is about **152 KB** (a deposit's about 61 KB) | Every Cloak action that spends a note carries one |
| Transaction size | Elysium's nodes take at most **95,000 bytes** per transaction (Arbitrum's sequencer default, written in Gloam's SDK) | A note spend no longer fits one transaction. Section 2b |
| `GloamProofStage` (Dec 10, SDK 0.14.0) | `0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2`, the same address on every chain, no owner, holds nothing. Part of the call is written on chain first as data contracts, then `forward(target, data, at, parts)` rebuilds the call and sends it to **any target** | Cloak's contracts can take staged calls as they are. Section 2b |
| Private swaps on the new vault (Dec 11, SDK 0.15.0) | `GloamVaultSwapV4c` on Elysium at `0x1983Ae1eF9310C0E75E75f6cDcaEd68AC286189c` (owned by Gloam's owner wallet). Same design as before (escrow key, refund, exit, pools behind a 3-day queue), tied to the new vault. Old-vault routers take no new swaps. Internal review only | Cloak's router keeps its design and is redeployed against the new vault. **Gloam will add Cloak's new routers to what its relay accepts** once they're on the new vault (Gloam, Dec 11) |
| Elysium assets (SDK 0.14.1) | The SDK lists HYPE and KNTQ next to USDC on Elysium, with native deposits on | Cloak already lists them; nothing to do beyond moving to 0.14.1 or later |
| New vault's deposit limits (read Dec 10) | Per deposit / in total: USDC 500 / 25,000, HYPE 12 / 600, KNTQ 1,400 / 70,000, $CLOAK 10,000,000 / 100,000,000 | Cloak's site shows these caps, not the old vault's |
| Proof checks on Elysium | shield `0x3bf9bd34f90c0387176a258039bbeb917b502b4c`, unshield `0x35c0f48c13ff8a1d02ccbaac6db20a256fa31f05`, transfer `0xe5449fdd96072c44fca678bcc5cc3733ba4a8e7c`. Guard `0xc476553ed6d41ceff5c298aa70a66573077ddac3` | Cloak's new launch and ecosystem vaults point at these same deployed checks (they hold no state), so Cloak deploys no verifier of its own for the vaults |
| Partner counting (Dec 10) | Gloam's dashboard counts withdrawals from **both** vaults, and has Elysium payout addresses | The monthly report reads both vaults (the partner note) |
| A live post-quantum test vault | **Base Sepolia** (84532): vault `0xe5449fdd96072c44fca678bcc5cc3733ba4a8e7c`, move router `0x0d717ffed340fec88c3db612c49c830ae9c974ab`, old vault `0x39E28Cde55CAB798874746ac52cb4B5Cc99a0194`. There's still no Elysium testnet vault | An option for a real-chain rehearsal (decision 6 in section 13) |
| Gas, measured by Gloam on an Elysium fork | Move 6.15M, deposit 5.63M, cash out 8.90M, private send 10.20M. Gloam's relay sends at most 25M per transaction | Section 5 |

## 2b. Staged proofs: every note spend goes in parts

A Cloak action that spends a private note (a swap, a batch order, a bid, a vote, a deposit seed, a payment) carries a
152 KB proof inside a call to a Cloak contract. Putting money back into a vault (a release, a refund, a swap's output)
carries a 61 KB deposit proof, which fits one transaction. That's over
Elysium's 95,000 bytes, so it goes through `GloamProofStage` in two steps:

1. **Write the parts:** `stageMany` writes the proof bytes that don't fit as data contracts, 3 parts per transaction
   on Elysium (about 5.3M gas a part, so about 16M for one proof). The parts' addresses follow from their bytes, so a
   retry writes only what's missing.
2. **Send the action:** `GloamProofStage.forward(target, data, at, parts)` with the Cloak contract as `target`. It
   rebuilds the full call and makes it. The Cloak contract and the vault see exactly the call they'd have seen in one
   piece.

**Cloak's contracts need no change for this** (checked Dec 11): the contracts that spend notes (`CloakRouterV5`,
`CloakGloamBatcher`, `CloakGloamBids`, `CloakGovernor`, `CloakLaunchSwap`, the vaults' own escrows) never check who
calls the function that carries the proof. The proof binds where the money goes, so a staged call does what a direct
one does. The few `msg.sender` checks they have are on other paths (factory set-up, the guardian, WETH and pool
manager callbacks, a venue paying the batcher). Each one is checked again on the fork with a staged call (Phase 1).

What changes:
- **Keeper relay:** sends each note spend in two steps through `GloamProofStage`, using `@gloamtrade/sdk`'s
  `proofStage` module (`stagePlan(chainId, target, call)`, `writeStagedParts`, `proofStageReady`). Its gas budget
  counts the writes too. A send whose final call fails after the parts were written has still cost the writes, as
  Gloam's relay records (#549).
- **SDK:** every escrow call path (`act` in `gloamGovern.ts`, the router, batcher, bids, receive) builds a stage
  plan when the call is over 95,000 bytes, and the browser waits for both steps. Sends from the user's own wallet,
  not the relay, ask for one signature per write transaction plus one for the action.
- **Two-note actions** (a swap or batch that spends two notes, a premium bid with its holder proof) carry two or
  more large proofs, so more parts to write. Measured per flow in section 5.
- **Simulation:** `GloamProofStage.join` returns the rebuilt call, so the SDK can simulate it against the target
  before writing anything.

Gloam's own relay already does all of this for its vault, its move router and its swap routers.

## 1. The baseline names

Every contract in the new system takes the plain name on the left. The Solidity is renamed to match (allowed now,
nothing is frozen). The old sources were removed (readable at commit `0d450b0`), so the contracts live on mainnet today stay buildable and
verifiable.

| Baseline name | Built from today's | What it does |
|---|---|---|
| **Gloam's vault** | Gloam's, not Cloak's | HYPE, USDC, $CLOAK, KNTQ |
| **CloakLaunchVault** | `CloakLaunchVault2` (factory list) | Tokens launched on Cloak, private from the first trade |
| **CloakEcosystemVault** | `CloakEcosystemVault2` (owner listing with a 3-day wait) | Tokens Gloam doesn't list that Cloak approves |
| VaultOwnerGuard (one per Cloak vault) | Gloam's guard, unchanged | Owner powers that can never swap a verifier |
| **CloakVaultMove** (one per Cloak vault) | An instance of Gloam's `GloamVaultMigrate`, unchanged | Moves a note from an old Cloak vault to its new one |
| **CloakRouter** | `CloakRouterV5` (+ `CloakRoutePools`) | Every private swap, every pool kind, all three vaults |
| **CloakRouterSettings** | `CloakRouterSettings` | Which hooks and pool kinds the router may use |
| **CloakQuoter** | `CloakQuoterV5` | Quotes the router's routes |
| **CloakTradeFee** | `CloakTradeFee` | Cloak's 0.5% on sales (and `CloakBuyFee`, the same contract, 0.25% on swaps out of Gloam's vault) |
| **CloakBatcher** | `CloakGloamBatcherV4` | Batch orders |
| **CloakReceive** | `CloakGloamReceive` | Receive addresses |
| **CloakBids** | `CloakGloamBids` (premium-aware) | Private sealed bids |
| **CloakFundsGate** | `CloakFundsGate` + Gloam's Groth16 funds verifier (final keys, section 4) | Holder proofs (premium bids, gated launches) |
| **CloakReceiptCheck** | `CloakReceiptCheck` + Gloam's Groth16 receipt verifier (final keys, section 4) | Payment receipts |
| **CloakFactory** | `CloakPremiumFactory` | Launches, with premium bids built in |
| **CloakAuction**, **CloakDrop**, **CloakEscrowDrop**, **CloakConfig** | the `…Premium` versions | Launch and drop contracts |
| CloakV4Hook, CloakV4Market, CloakSeeder, CloakRamsesSeeder, CloakSpotBook, CloakWHYPE, CloakDelayed, CloakLaunchpadCheck | unchanged | |
| CloakBurner, CloakBuyback, CloakGovernor | unchanged | $CLOAK |

Retired, not in the baseline, and removed from the repo (done Dec 11; mainnet's deployed copies stay on chain as legacy, rule 8): `CloakRouterV4`, `CloakRouterV4Montra`, `CloakLaunchSwap`, `CloakLaunchSwapV4`,
`CloakGloamBatcher`, `CloakV2PairSwap` (if the router's V2 kind covers it), `GloamFundsCheck` and the two
`Gloam…VerifierFinal` (Groth16). **To check while renaming:** that `CloakRouter` covers everything `CloakLaunchSwapV4`
and `CloakV2PairSwap` do today. If it doesn't, they stay under plain names.

Deployment records get the same treatment: one `deployments/elysium-<network>.json` per network with the baseline
names as keys, replacing the many `-gloam`, `-v2-factory`, `-router-v5`, `-premium…` files (kept in
`deployments/legacy/`).

## 2. What happens to each mainnet contract

| Today on mainnet | Address | Action |
|---|---|---|
| CloakLaunchVault | `0x8490…1726` | **Replaced.** Old one: deposit limits to zero, open for withdrawals and moves |
| its guard | `0x025b…7a51` | Kept for the old vault. New guard for the new one |
| CloakEcosystemVault | `0x5ab0…046d` | **Replaced**, same as above |
| its guard | `0xcea1…fa41` | Same as above |
| CloakRouterV4 | `0x13de…03b3` | **Replaced** by CloakRouter. Old one retired from the site and keeper |
| CloakTradeFee | `0xb6aa…5094` | Kept if CloakRouter can use it as is, else redeployed |
| CloakLaunchSwapV4 | `0xa0ae…7818` | **Retired** (CloakRouter covers it, to be checked) |
| CloakGloamBatcherV4 | `0xabc1…b16a` | **Replaced** by CloakBatcher |
| CloakGloamReceive | `0xe2a8…ef9e` | **Replaced** by CloakReceive. Every receive address changes |
| CloakGloamBids | `0x0334…1758` | **Replaced** by CloakBids |
| CloakFundsGate + verifier | `0xdcd4…7d91`, `0x28ee…3881` | **Replaced**, same Groth16 circuit, bound to the new vaults |
| CloakReceiptCheck + verifier | `0x3909…efb9`, `0x284d…3d71` | **Replaced**, new circuit |
| CloakFactory, CloakConfig, v4 hook | `0x01Bb…fB12`, `0xbf9d…3080`, `0x0df8…2a80` | **Kept** (no proofs). The new CloakLaunchVault lists this factory, so its tokens keep working. CloakFactory (premium) is added beside it |
| Drop factory, spot book, escrow drop factory | `0x6b10…0ca3`, `0x6c3e…12d7`, `0xa995…d7d9` | **Kept**. Premium drops added beside them |
| $CLOAK burner | `0x93a7…48f9` | **Kept** |
| Memo board, WHYPE, PoolManager | `0xb99d…075a`, `0x6521…7d15`, `0xe2e1…23f1` | **Kept** (not Cloak's, or no proofs) |
| New on mainnet | | CloakBuyback, CloakGovernor, CloakRouterSettings, CloakQuoter, CloakVaultMove ×2, CloakFactory (premium) and premium drops |

## 3. Moving users' money

| Where the money is | How it moves | Fee |
|---|---|---|
| Gloam's old vault (HYPE, USDC, $CLOAK, KNTQ) | Gloam's move router, sent by Cloak's keeper | Gloam's 0.5% on the way out (half of it is Cloak's under the partner deal) |
| Cloak's old launch vault (launch tokens) | CloakVaultMove for the launch vault | The old launch vault's own fee, which is Cloak's. Not waived for now: decided after seeing how Gloam handles its own (Bob, Dec 9) |
| Cloak's old ecosystem vault | CloakVaultMove for the ecosystem vault | Same |

**On testnet everything starts anew** (Bob, Dec 11). Rule 8's care for old contracts is for mainnet. On testnet every
Cloak contract is deployed fresh under its baseline name, and every old one is cleared from the app, the pages, the SDK's
testnet entry and the repo. After the switch there is one launch vault and one ecosystem vault, the new ones. The only
two old contracts kept, labelled legacy, are the two HYPE vaults, because their money moves into the new post-quantum
test vault:

| Legacy testnet HYPE vault | Address | How its money moves |
|---|---|---|
| Cloak v1's HYPE pool (WHYPE notes) | `0x3ACB22829bb422446caaDd8546e65ab530A53031` | v1's withdraw to a fresh receive address, collected into the new vault (`MIGRATION-V1.md`, the Portfolio card), pointed at the post-quantum vault |
| Cloak v2's test vault (Cloak's copy of Gloam's old vault) | `0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678` | That copy's `GloamVaultMigrate` into the post-quantum test vault (section 12c), every asset it holds |

Cleared without a move: launch vaults v1 (`0x0b7b…0f56`, 5,151 test HALO, left behind) and 2, ecosystem vaults v1 and
2, and every other old testnet contract (routers, swaps, batchers, bids, receive, funds and receipt checks, factories,
the old governor and token-side test contracts once their replacements are live).

The site's "Move to the new vault" flow:
- shows every old-vault balance, one button per note or one for all;
- proves the old note (Groth16) and the new note (post-quantum) in the browser;
- sends through the keeper;
- moves notes the batcher or a bid is still holding only once they're released.

Notes in a pending swap, batch or bid escrow finish or refund on the old contracts first, then move.

**Stopping deposits into the old vaults:**
- Cloak's vaults: `lowerDepositLimit` to zero on the old launch vault and ecosystem vault (instant through the guard).
- The site and SDK stop offering any deposit into an old vault.
- Gloam's old vault is Gloam's to close. Cloak's site stops depositing there the day it switches.

## 4. Cloak's own proofs

**Decided (Dec 11): `CloakFundsGate` and `CloakReceiptCheck` stay on Gloam's Groth16 circuits and final ceremony keys,
as Gloam keeps its own.** Gloam moved only the proofs its vaults check to post-quantum. Its shareable proofs (funds,
payment, payroll total) stay Groth16 on purpose, and work on notes in the post-quantum vault, which keeps the same
Poseidon note tree (Gloam's `app/src/lib/proofSystemCopy.ts`, docs/proofs). The rule: a proof needs post-quantum
security when faking it could take money.

- **Holder gate.** A forged holder proof could at most win a holder's boost or a gated allocation. It can't take
  anyone's money: a bid is still paid in full from a note the post-quantum vault checks.
- **Receipt check.** A view. It moves nothing.
- **Cost of the alternative, measured.** The post-quantum version was built and passed (Cloak's copy of Gloam's
  prover with a one-note funds circuit and Gloam's receipt circuit, 100.62 bits, about 10M gas per note on Gloam's
  `PQVerifier`, up to four notes per entry each signed by an entry key). Against the Groth16 gate: about 30 times the
  gas, up to four transactions per entry instead of one, 152 KB proofs sent in parts during a bidding window, and
  circuits only Cloak has reviewed, against Gloam's circuit on the ceremony's keys.
- **No lock-in.** A gate holds no money, so a post-quantum gate can be deployed for new launches at any time without
  moving anything. The built version is at commit `3093531` (prover, verifiers, SDK, tests).
- **What the site says.** Like Gloam, holder and receipt proofs are not called post-quantum. They're checked by
  Cloak's launch contracts, separate from the vault, which uses post-quantum sealing.

The Groth16 verifiers come back under their names (`GloamFundsVerifierFinal`, `GloamReceiptVerifierFinal`). The
baseline deploys fresh copies of the gate and the receipt check bound to the post-quantum vault and the launch vault.

## 5. Gas

Every flow is measured on a fork before testnet, with real post-quantum proofs:

| Flow | Proofs checked | Must fit under |
|---|---|---|
| Cash out, private send | 1 | 32M |
| Private swap (router) | 1 to 2, plus the pool swaps | 32M |
| Batch order settle | several notes per round | 32M, so the round size may shrink |
| Sealed bid (premium) | holder proof + spend | 32M |
| Move from an old vault | 1 old (Groth16) + 1 new | 32M |
| Governance deposit and release | 1 to several | 32M |

Anything over the limit is split into steps before it ships. The keeper's hourly gas budget (`GLOAM_RELAY_HOURLY_SPEND`)
gets raised to match proofs that cost about 20 times more.

What Gloam measured on an Elysium fork (pq-core's verifiers at 242c9133), as a floor for Cloak's flows: a move
6.15M, a deposit 5.63M, a cash out 8.90M, a private send 10.20M. Writing a 152 KB proof's parts adds about 16M, in its
own transaction (section 2b). So one Cloak action that spends one note is about 16M to write plus about 9M and the
action's own work to send, and Gloam's relay sends at most 25M in one transaction. A flow over 25M in its final step
is split or redesigned before it ships.

## 6. SDK, MCP and npm

- `@gloamtrade/sdk` 0.12.0 → **0.15.0 or later** (0.14.0 at the very least, for staged sends). Check proving time in
  the browser on a phone. Gloam's prover is the only one used. What changed in every version since Cloak's 0.12.0,
  and what Cloak does about each:

| Version | What changed in Gloam's SDK | What Cloak changes |
|---|---|---|
| 0.12.0 (Dec 3, Cloak's today) | Post-quantum receive keys (`gloamr2.…`, ML-KEM-768 and P-256). Payers need 0.12.0 or later to pay a `gloamr2` address | Already in: Cloak's receive page shows `gloamr2` with a copyable old-style address |
| 0.13.0 (Dec 9) | `PQ_VAULTS`, `pqVaultFor`, `networkVaults` and `pqNetwork` (new vault with the old one as `legacyPool`). `pqProver` and `pqWasmBackend` (the real prover, about 61 KB and 152 KB proofs). `planVaultMove`, `buildVaultMove`, `buildVaultMoveFinish` (move a note; a move whose unshield landed alone is finished by anyone). `relayVaultMove`. `cashOutTargetProblem` refuses a cash out to a new vault or its move router. Relay sends name their vault | Cloak's prover config switches to `pqProver` for the new vault and keeps Groth16 for old-vault spends. The move flow uses `planVaultMove` and `buildVaultMove`, and offers `buildVaultMoveFinish` for a stuck move. Every escrow call names which vault the note is in |
| 0.13.1 (Dec 9) | The new vaults on every EVM mainnet, Elysium included. **Its agent signing allowlist named only the old vault (fixed in 0.13.2)** | Never use 0.13.1 |
| 0.13.2 (Dec 9) | Allowlists point at the new vault, plus `gloam.move.migrate` and `gloam.vault.legacy.unshield` for old-vault money | Cloak's MCP spending rules follow the same split: old vault for moves and cash outs only |
| 0.14.0 (Dec 10) | `proofStage`: `stagePlan`, `writeStagedParts`, `writtenParts`, `remainingWrites`, `proofStageReady`, `proofPartAddress`, `txMaxBytes`, `fitsOneTx`, `PROOF_STAGE_ADDRESS` | Section 2b: every Cloak note spend goes through it |
| 0.14.1 (Dec 10) | Elysium lists HYPE and KNTQ with native deposits on. A native deposit's plan names HYPE, not ETH | Nothing beyond moving to it |
| 0.15.0 (Dec 11) | Swaps on the post-quantum routers (`GloamVaultSwapV4c` on Elysium), sent in parts. Old-vault routers take no new swaps (`takesNewSwaps`, `SWAP_ROUTER_OLD_MESSAGE`). `vaultSwapRouter` gives only the new router | Cloak's trade page never offers a new swap through an old router, Gloam's or Cloak's. Refunds and exits through old routers still work |

- `@cloakely/sdk`:
  - the baseline addresses;
  - the move flow;
  - old vaults readable for withdrawals and moves only;
  - no deposits to an old vault.
- `@cloakely/sdk` and `@cloakely/mcp`: npm still has **0.9.2 from Nov 8**, the repo is at 0.10.0. **Decided (Bob,
  Dec 9): 1.0.0 is published at mainnet launch**, the baseline, with the changelog. Nothing is published before then.
- `vendor/gloam` pin moves to the Gloam commit the baseline is built against (never edited). Today it's `32ad11ed`
  (Nov 12). Gloam's `main` was at `5e82e3cc` on Dec 11 (SDK 0.15.0).

## 7. Keeper

- New addresses in `render.yaml` for both services:
  - `GLOAM_VAULT` = Gloam's new vault;
  - the new Cloak vaults;
  - `GLOAM_ESCROWS` = CloakRouter, CloakBatcher, CloakReceive, CloakBids, CloakFundsGate;
  - `GLOAM_ROUTERS` = Gloam's move router and `GloamProofStage` (`0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2`);
  - staged sends: the relay writes a note spend's parts, then sends `forward` (section 2b). Its hourly gas budget and
    its gas cap per transaction (25M, as Gloam's) count both.
- The old vaults stay in its list for withdrawals and moves.
- **Gloam partner relay:** set `GLOAM_PARTNER_VAULT` to Gloam's new vault, `GLOAM_API_KEY` in Render's secrets. Built
  and tested Dec 9 (`services/keeper/gloamPartner.mjs`). The first live check is one small mainnet cash out after the
  move.
  Private sends on that vault can go through it too (Dec 26): set `GLOAM_PARTNER_SENDS_MONTHLY` to the most HYPE of gas
  they may use in a month. Off unless set. Past it, or on any refusal, the keeper sends them itself. Tested with a
  stand-in for Gloam's relay (`e2e-gloam/fork-partner-sends.mjs`), which doesn't serve Elysium testnet.
- The buyback job, the batcher, bids and reveals point at the baseline contracts.

## 8. Site

- `config.ts` reads the one baseline deployment record per network.
- The move flow (section 3), and a banner while old-vault balances exist.
- No deposit path into an old vault.
- New receive addresses, with a note that old ones still work only until the old receive contract is retired.
- Volume page: old contracts stay in its lists, new ones added, moves left out (rule 6).
- **Legacy or post-quantum, shown everywhere a balance is** (Bob, Dec 9). Under "HYPE in the vaults" on the Volume
  page, one line per kind: "Post-quantum vaults: X HYPE" and "Legacy vaults: Y HYPE (moving to post-quantum)". The
  same label on each vault in `/security`, and on each balance in the app ("Legacy vault, move it" with the move
  button). Once a legacy vault is empty, its line says "Legacy vaults: empty" and stays, so the history reads right.
- `/security` lists every baseline contract with its address, its explorer link and "source verified".
- **Proposal comments switched on** (D-23, Bob Dec 9). `/api/comments` keeps them in a Redis store and is off until
  the store exists. On the mainnet Vercel project (`cloak`): add the Upstash Redis integration from Storage, which sets
  `KV_REST_API_URL` and `KV_REST_API_TOKEN`, and set `GOVERNORS_99901` to the baseline CloakGovernor's address, so
  comments are only taken for Cloak's own governor. The testnet project (`cloak-testnet`) gets its own store, so
  testnet comments never mix with mainnet ones. Check by posting one comment on a mainnet proposal and reading it
  back on another device.
- Docs, the whitepaper, `RULES.md`, `AUDIT-SCOPE.md` and the roadmap updated to the baseline names.

## 9. The deploy plan

One script per network deploys the whole baseline in a fixed order: `e2e-gloam/deploy-baseline.mjs`. It replaces the
many `deploy-*.mjs` scripts (removed; listed in `e2e-gloam/RETIRED.md`). Mainnet's version is `e2e-gloam/deploy-baseline-mainnet.mjs`. It runs in three modes, like today's scripts:

```bash
node e2e-gloam/deploy-baseline.mjs --rehearse    # a fork of the target network, as the owner wallet, writes nothing
```
```bash
node e2e-gloam/deploy-baseline.mjs --plan        # prints every contract, constructor argument and setting it will use
```
```bash
node e2e-gloam/deploy-baseline.mjs               # the real deploy, with Bob's key, only after a clean rehearsal
```

**Order** (each step reads back what it wrote, and stops on the first mismatch):

1. **Inputs checked:** Gloam's post-quantum vault and its proof checks, the move router, Poseidon2, the memo board,
   WHYPE, PoolManager, the kept launch side (factory, config, hook, drops), the $CLOAK token, the treasury and owner
   wallets. Each address must have code, and the vault's code must match Gloam's published release.
2. **Cloak's proof checks:** Gloam's Groth16 funds and receipt verifiers on the final keys (section 4).
3. **Vaults:** CloakLaunchVault (listing today's mainnet factory and CloakFactory), CloakEcosystemVault. Withdraw fee
   and recipient set, then each handed to a new VaultOwnerGuard.
4. **Moves:** CloakVaultMove for each Cloak vault (old → new), Gloam's `GloamVaultMigrate` code unchanged.
5. **Launch side additions:** CloakFactory (premium), the premium drop contracts, admitted by the new launch vault.
6. **Router:** CloakRoutePools library, CloakRouterSettings (approved hooks and pool kinds), CloakRouter,
   CloakQuoter, CloakTradeFee (kept or new).
7. **Escrows:** CloakBatcher, CloakReceive, CloakBids, CloakFundsGate, CloakReceiptCheck.
8. **$CLOAK:** CloakBuyback and CloakGovernor (the burner is kept).
9. **Roles:** owner, guardian, pauser and keeper roles to their wallets. Two-step ownerships accepted by the receiving
   wallet. The deploy wallet ends with no power.
10. **Record:** `deployments/elysium-mainnet.json` with baseline names, addresses, deploy blocks, compiler settings.
11. **Verify:** `e2e-gloam/verify.mjs` on every contract (section 10). Nothing is pointed at until all say verified.
12. **Old vaults:** deposit limits to zero on the old launch and ecosystem vaults. Done last, after the site switch,
    so there's never a moment with nowhere to deposit.

**The switch, on mainnet:**

| Step | Who | Undo |
|---|---|---|
| Deploy, verify, record (steps 1 to 11) | Claude, Bob's key | Nothing points at it yet, so nothing to undo |
| Keeper on the new addresses, partner relay on | Bob, in Render | Revert the Render settings |
| Site on the new record, move flow on | Merge to main | Revert the merge |
| Old Cloak vaults' deposits to zero | Bob's key | Can be raised again through the 3-day timelock |
| Comments store and `GOVERNORS_99901` on the mainnet Vercel project | Bob, in Vercel | Remove the variables: comments switch off, nothing else changes |
| npm 1.0.0 | Claude | A patch release, never an unpublish |

Gas for the whole deploy is measured in the rehearsal and topped up on the deploy wallet before step 1.

## 10. Verification

Every contract is source-verified on the Elysium explorer as part of its deploy, not afterwards:
- each deploy script writes the exact compiler settings (solc version, optimizer runs, via-IR, EVM version, linked
  libraries such as `CloakRoutePools`, constructor arguments) into the deployment record;
- a new script, `e2e-gloam/verify.mjs`, submits each contract's standard JSON input to the explorer and checks it
  matches byte for byte;
- a contract counts as live only when the record says `"verified": true`.

## 11. The order of work

**Phase 0, now (no Gloam approval needed)**
- [x] Merge every branch's real work into `continuous-innovation` (Dec 9: `postquantum`, `Migration`, the Ramses
      proposal)
- [x] Gloam partner relay in the keeper, off until switched on (Dec 9)
- [x] Gloam partner report script and back pay (the partner note, Plan 1). Dec 11: `scripts/gloam-partner-report.mjs`, fees agreed, back pay to block 22,095,174 counted (0.132 HYPE, 0.019 USDC, 0.0128 KNTQ)
- [x] Rename to the baseline names (section 1), all tests passing. Old sources removed rather than moved to `legacy/` (readable at `0d450b0`); the last test copies of retired contracts deleted Dec 11
- [x] One deployment record per network, with the baseline keys. Dec 11: testnet done (`layout: "baseline"`); Dec 12: mainnet (`deployments/elysium-mainnet.json`)
- [x] `e2e-gloam/deploy-baseline.mjs` (section 9), `e2e-gloam/verify-baseline.mjs` and compiler settings in every deploy (Dec 11)
- [ ] Move `vendor/gloam` and `@gloamtrade/sdk` to 0.15.0 or later (section 6). Dec 11: vendor/gloam at 5e82e3c (0.15.0), the npm SDK at 0.14.1 (the newest published). Measure every flow's gas on a mainnet
      fork against Gloam's new vault, staged parts included (sections 2b and 5)
- [ ] Staged sends in the keeper relay and the SDK, through `GloamProofStage` (section 2b), tested on a fork with
      every Cloak contract as the target. Dec 11: the keeper relay and Cloak's own planner (`cloakStagePlan`) done and tested against
      GloamProofStage's real code; Dec 13: the SDK's own-wallet path too (`walletCoreSubmitter`, SDK 1.0.1, on a mainnet fork against GloamProofStage's code); a fork run with each Cloak contract as the target still to do
- [x] Cloak's funds and receipt proofs: stay on Gloam's Groth16 final keys, as Gloam keeps its shareable proofs (section 4, Dec 11)
- [ ] The move flow in the SDK and site, tested on a fork. Dec 11: in the SDK (`legacyVaults`, `legacyBalances`,
      `moveToPostQuantum`) and live on testnet from the old test vault, 7 of 7 (`e2e-gloam/live-pq-move.mjs`, about
      6.06M gas a note). The site's move card is built (Portfolio, "Legacy vault, move it"); Cloak v1's HYPE pool still to do

**Phase 1, testnet (Cloak's copy of Gloam's stack, section 12c) and mainnet forks**
- [x] Deploy the copy of Gloam's post-quantum stack on Elysium testnet (section 12c), every step read back. Dec 11:
      `deployments/elysium-testnet-pq.json`, vault `0x7D52…C093`, move router from the old test vault `0x7575…4191`,
      GloamProofStage at its mainnet address. Circuit check ALL OK; the vault's code equals Gloam's mainnet vault
      byte for byte except PoseidonT3, the verifiers equal mainnet's outside their data addresses; all source-verified.
      Gloam's swap router (step 5) not deployed: Cloak's swaps go through CloakRouter
- [x] Deploy the baseline on testnet against it, verified, and point testnet.oncloak.xyz and the testnet keeper at it (Dec 11: 25 contracts plus OTC source-verified; site and keeper switched; the keeper's relay endpoint fixed for post-quantum request sizes)
- [x] Every flow on testnet with real waiting: shield, send, cash out (staged), swap, batch, bid (premium), receive,
      governance, buyback, OTC, and the move out of each old test vault. Dec 11, live through the live keeper: shield, send,
      cash out (a link claimed to a gasless wallet), payment links, swap both ways, premium launch and drop with private
      holder bids, governance with HYPE rewards, the move from the old test vault, the post-quantum stress run. Dec 12, live through the
      live keeper as well: a receive address, a batch round settled by the keeper, the buyback split, samples and buy
      (`e2e-gloam/live-testnet-flows.mjs`, 8 of 8), and OTC (`e2e-gloam/otc-live.mjs`, 9 of 9)
- [x] `deploy-baseline.mjs --rehearse` on a mainnet fork, clean. Dec 11: `e2e-gloam/deploy-baseline-mainnet.mjs --rehearse`, against Gloam's live post-quantum vault with mainnet's roles, 16 of 16 checks; Dec 12 rerun: 21 of 21 checks (the vesting deployers and OTC added), 128M gas, 0.064 HYPE at 0.5 gwei; before OTC, 110M gas, 0.055 HYPE at 0.5 gwei (the 0.0046 first quoted was a fork whose base fee had drifted)
- [x] Every flow on the fork with real post-quantum proofs: shield, send, cash out, swap, batch, bid (premium), receive,
      governance, buyback, and the move from each old vault. Dec 11 (`e2e-gloam/mainnet-baseline-flows.mjs`, 29 checks,
      507 s, on Gloam's live post-quantum vault): shield, send, cash out, a $CLOAK buy and sell on Montra's pool, a
      receive address, the moves out of Gloam's old vault and Cloak's old launch vault (ECASH, the only token users hold
      there; the old ecosystem vault is empty), a premium launch with a private holder bid admitted and finished by the
      keeper's loop, a batch round on it, a proposal's whole life with HYPE rewards, the buyback's split, buy and burn
- [x] Gas of every flow recorded (section 5). Dec 11, mainnet fork at 0.5 gwei: shield 5.7M gas (0.0028 HYPE), send 9.7M (0.0049), cash out 8.3M (0.0042), $CLOAK buy or sell 13.7M (0.0069), receive 6.0M (0.0030), move from Gloam's old vault 6.0M (0.0030), propose + deposit + vote 26.5M in 3 txs (0.0133), release 11.2M in 2 (0.0056), buyback buy 0.4M (0.0002), premium holder bid 8.8M (0.0044), a batch sale of 6 standard-size orders 51.3M (0.0257), move from Cloak's old launch vault 6.1M (0.0031). In `e2e-gloam/mainnet-baseline-flows.last.json`
- [x] Security review of everything changed, findings fixed (Dec 11: 5 found and fixed; Dec 12: the final sweep, its High and Medium off-chain findings fixed)

**Phase 2, mainnet (Bob's sign-off)**
- [x] Deploy the baseline on mainnet, verified (Dec 12, blocks 23,463,847 to 23,464,628: 35 contracts, all source-verified, owner wallet's four accepts done)
- [x] Keeper on the new addresses, partner relay on (Dec 13: `/health` at the launch merge, partner relay serving Gloam's post-quantum vault)
- [x] Old Cloak vaults' deposit limits to zero (Dec 13: the old launch vault's four launch tokens, ECASH, GLOAK, RLY and CCAT, through its guard; HYPE, USDC, KNTQ and $CLOAK and the old ecosystem vault were already 0. Reopening goes through the guard's 3-day timelock; the old values were 1e27 per deposit and 1e29 in total)
- [x] Site live with the move flow (Dec 13: Bob's balances moved out of the old vaults)
- [ ] One small cash out through Gloam's partner relay, seen on Gloam's dashboard. Dec 13: the key reaches Gloam (the address fix), but Gloam's relay answers 502 rpc on Elysium post-quantum cash outs: its stage plan uses 95,000-byte transactions where Elysium's nodes take about 85,000. Sent to Duke; the keeper sends each refused cash out itself meanwhile
- [ ] Comments switched on (section 8): store connected and `GOVERNORS_99901` set (Dec 13, the API answers on: true); one comment posted and read back once a proposal exists
- [ ] Every mainnet-only check in section 12b, in its order, with small amounts
- [x] Publish `@cloakely/sdk` and `@cloakely/mcp` 1.0.0 (Dec 13, from GitHub Actions with provenance, `.github/workflows/publish.yml`)
- [ ] Announce

**Phase 3, after**
- [ ] The audit, on the baseline's commit
- [ ] Retire the old receive contract once old receive addresses go quiet
- [ ] Rework and update the pitch page (`apps/web/src/pages/Pitch.tsx`) for the post-quantum build: the baseline contracts and names, post-quantum vaults and sealing, the move from the legacy vaults, figures read from the chain (Bob, Dec 11). The last task.

## 12. Testnet meanwhile: the features built since mainnet launch

Testnet keeps the old kind of vault. These are on `continuous-innovation`, built and not on mainnet, and are tested
there now. They ship to mainnet inside the baseline.

| Feature | Testnet state | What's left to test |
|---|---|---|
| CloakBuyback | Deployed, partly battle-tested | The timed checks (a day of price samples, a week of buys) and the instant refusals |
| CloakGovernor and `/app/govern` | Deployed, part A passed | Apply step (Dec 9), part B: propose, deposit, vote, revote, release, exit from private tCLOAK |
| Premium bids (launches and drops) | Factories deployed | Bids end to end in the app and keeper |
| CloakRouterV5 with Ramses and V2 pools | Deployed | Swaps through each pool kind from the app |
| CloakLaunchVault2 and CloakEcosystemVault2 | Deployed | Listing a token, the 3-day wait, trading |
| Payment links v2 | Site and SDK | Create, open, claim, the claimed state |
| Create page: Uniswap v4 or Ramses pool | Site | A launch on each |
| Volume page (every router, bridges, drops, sends) | Site | Figures against the chain |
| Bridge on Relay's quote v3 | Site | A bridge in and out |
| `/security` page | Site | Every address and link |

**Measured live on Elysium testnet (Dec 11, `e2e-gloam/live-pq-vault.mjs`, 8 of 8)** on Cloak's copy of Gloam's stack,
Cloak's SDK and the keeper's relay: a post-quantum deposit 5.72M gas (one transaction, 61 KB proof); a private send
9.74M and a cash out 8.38M, each after one write transaction of its proof's parts through GloamProofStage.

**Elysium's real transaction size.** Elysium testnet's nodes refuse a signed transaction over 85,000 bytes
("oversized data"), not the 95,000 Gloam's SDK has for Elysium. Cloak's planner (`cloakTxMaxBytes`) uses 85,000 on
both Elysium networks: mainnet's limit couldn't be read without sending, and no staged send has landed there yet.
To tell Gloam: their SDK's 95,000 would fail a staged send on Elysium testnet, and may on mainnet.

## 12b. Only on mainnet: what testnet can't test

Some of what ships in the baseline can't run on Elysium testnet at all, because the contracts it talks to only exist
on mainnet. These were tested on mainnet forks only. On launch day each gets a first real run on mainnet, with small
amounts, in this order, right after the switch and before anything is announced. A failure stops the list, and the
feature stays switched off on the site until it's fixed.

| Feature | Why not on testnet | Tested so far | First real run on mainnet |
|---|---|---|---|
| Gloam's own post-quantum vault and the moves out of its old vault | Testnet runs Cloak's copy of the stack (section 12c), not Gloam's real vault and its real old-vault money | Cloak's testnet copy and mainnet forks with real post-quantum proofs (Phase 1) | Shield, send and cash out 1 HYPE each. Move a small balance out of each old vault, Gloam's and Cloak's |
| Gloam partner relay (cash outs credited to Cloak) | It only serves Gloam's post-quantum vault | The keeper code, against a stand-in | One small cash out, seen on Gloam's partner dashboard (Phase 2) |
| Ramses pools and launches into Ramses | Ramses is only on mainnet, with no testnet factory | `part32-ramses-launch.mjs` (retired with router V5, `e2e-gloam/RETIRED.md`) and the router runs on a mainnet fork; the baseline's Ramses factory is deployed in the mainnet rehearsal | A small private buy and sell through a Ramses pool, then one small launch into Ramses. Ramses reaches mainnet only with the baseline (Bob, Dec 7) |
| Private $CLOAK trading through Montra's hook | Montra and $CLOAK's real pool are only on mainnet | Router runs on a mainnet fork through Montra's real hook | A private buy and sell of a little $CLOAK |
| CloakBuyback against $CLOAK's real pool | The real pool, its price history and Montra's fee only exist on mainnet. Testnet has no USDC pool, so the USDC sweep was never run | The instant checks on testnet, the USDC sweep and real pool on a mainnet fork | One small buy from the keeper's weekly round, the 75% burn seen on chain, then a small USDC sweep |
| $CLOAK holder rewards earned by lockers (D-17) | Only the real $CLOAK pays holder rewards | A stand-in token in the unit tests; HYPE sent to the governor on testnet and on a mainnet fork | `collectHolderRewards` once the governor holds locked $CLOAK, then a release paying its HYPE as a private note |
| Solana deposits and the bridge (Relay) | Relay only routes to Elysium mainnet | Quotes only, the key on the server | One small USDC deposit from Solana, one small bridge in and out |
| Gloam back pay and the monthly partner report | It reads mainnet history | Read-only runs against mainnet | Run it for the first month after the switch and send it to Gloam |
| Comments | Each network has its own store | The API against a stand-in store (8 of 8) | One comment posted and read back (section 8) |

Gas for each of these is part of the Phase 1 measurements, so none of them meets Elysium's 32M limit for the first
time on mainnet.

## 12c. Cloak's copy of Gloam's post-quantum stack on Elysium testnet (Bob, Dec 11)

**Why.** Gloam has no post-quantum vault on Elysium testnet (its SDK's `ELYSIUM_TESTNET.pool` is empty), and Base
Sepolia isn't Elysium. Cloak did the same for the old kind of vault: its testnet runs on Cloak's own deploy of Gloam's
`ShieldPoolPayments` (`0xA5ebd1F2e1F90d957C0459BA0dC892b0189B1678`). This repeats that for the new stack, so testnet
behaves as mainnet will: the same code, the same 95,000-byte transaction limit, the same gas, the same staged sends.

**What gets deployed, all from `vendor/gloam` at the commit the baseline pins (never edited), with Gloam's own
scripts and settings, run by the person holding the testnet key:**

| Order | Contract | Gloam's script | Notes |
|---|---|---|---|
| 1 | Circuit check | `packages/pq-prover/scripts/check-circuits.sh --recompile` | Must end `ALL OK` (needs circom 2.1.9, circomlib 2.0.5). Gloam's deploy scripts refuse to send without it |
| 2 | `PQDataStore`, 13 data contracts, `PQShieldVerifier`, `PQUnshieldVerifier`, `PQTransferVerifier` | `script/DeployPQVerifiers.s.sol` | 17 transactions, about 56.5M gas for the data (5.4M each at most, under testnet's 32M cap) and 1.7M per verifier. Each verifier refuses circuit data whose hash isn't the one it pins, so the result is Gloam's verifiers exactly |
| 3 | `PQInputCheck` x3, `DualProofVerifier`, `ShieldPoolPayments`, `VaultOwnerGuard`, `GloamVaultMigrate` | `script/DeployPQVault.s.sol` (`script/PQVaultDeploy.sol`) | The vault is the live source unchanged. Its owner guard's controller is the testnet main wallet. Fee and deposit limits copied from Cloak's old test vault. The move router points from Cloak's old test vault to the new one |
| 4 | `GloamProofStage` | `script/DeployProofStage.s.sol` | Through the deterministic CREATE2 deployer `0x4e59b44847b379578588920cA78FbF26c0B4956C` (present on Elysium testnet, checked Dec 11) with salt 0, so it lands at **`0x2c00706190Ea23f8c56Fe6f8706e83b5F9D177d2`, its mainnet address**, provided it's built from the same compile |
| 5 | `GloamVaultSwapV4c` | `script/DeployVaultSwapPQ.s.sol` | Gloam's swap router on the test vault, with the testnet pools Cloak uses |
| 6 | Listings | the guard's `setDepositLimit` | tCLOAK, test USDC, test KNTQ and HYPE, as on Cloak's old test vault |

**After the deploy:**
- Read every address back and record it in `deployments/elysium-testnet-pq.json`: what Gloam's `pq-plan.json` records
  for a network, under the same keys, plus deploy blocks.
- Check the vault's runtime code equals Gloam's mainnet vault `0x10c4b04c78c9d4713877f36f0ded13ac61f487e1` byte for
  byte except the immutable verifier and Poseidon addresses, and each verifier's code equals Gloam's on mainnet. Gloam's
  `test/fork/PQMigrateFork.t.sol` does the same check for its own deploys and can be pointed at this one.
- The SDK's testnet entry, testnet.oncloak.xyz and the testnet keeper point at the copy. `@gloamtrade/sdk`'s
  `pqNetwork` takes a custom vault table (`pqNetwork(net, table)`), so the copy is passed in the same way.
- The baseline (section 9) deploys on testnet against it, then every flow in Phase 1 runs there.
- Cloak's old test vault stays open for moves and cash outs, exactly as mainnet's old vaults will.

**Costs:** test HYPE only, mostly the 56.5M gas of circuit data. Top up the testnet main wallet
(`0xA650a2f878b15d1202bA3AF3E7dAFd959DA168d6`) first.

## 12d. $CLOAK decisions that change the baseline's contracts (Dec 11)

- **Built (Dec 11).** **`CloakGovernor` pays lockers the HYPE on their locked $CLOAK** (D-17, replacing D-10). The governor tracks each
  lock's share of the HYPE $CLOAK pays it (amount times time locked, a running reward-per-token index updated on every
  lock change), claims it from $CLOAK (`claimRewards`), and pays each lock's HYPE at release and exit, into the
  locker's private balance as a HYPE note next to the $CLOAK notes. `forwardHolderRewards` and `rewardsTo` go.
  Tests: rewards split exactly among locks of different sizes and lengths, nothing lost to rounding beyond a known
  dust bound, a lock that exits early gets only what it earned, the invariants add "HYPE held = HYPE owed to locks".
- **Gloam's vault and $CLOAK's rewards** (D-25): nothing for Cloak to build. When the buyback is deployed, send its
  address to Gloam for the claim hook in Gloam's next Elysium vault.
- **Voting with liquidity** (D-17) is not in the baseline. It's on the roadmap for later.

## 13. Decisions

To decide (Dec 11):
6. **Base Sepolia for a real-chain rehearsal?** Mostly answered by decision 1's change (Dec 11): Elysium testnet gets
   its own copy, which is closer to mainnet than Base Sepolia. Base Sepolia stays optional. Gloam now has a live post-quantum test vault there (section "What
   Gloam changed after that"). It isn't Elysium: Base's transaction limit is 131,072 bytes (2 parts per write, not
   3), it has no Montra or Ramses, and gas differs.


Made (Bob, Dec 9):
1. ~~Nothing post-quantum on testnet~~. **Replaced Dec 11:** Cloak deploys its own byte-for-byte copy of Gloam's
   post-quantum stack on Elysium testnet and tests everything there (section 12c). Mainnet forks stay for what only
   mainnet has.
2. No fee waiver for moves yet. Wait and see how Gloam handles its own.
3. ~~Cloak builds its own two post-quantum circuits~~. **Replaced Dec 11:** built and measured, then kept on Gloam's Groth16 final keys, as Gloam keeps its shareable proofs: a forged holder or receipt proof can't take money, and the post-quantum version cost about 30 times the gas and up to four transactions per entry (section 4, built version at `3093531`).
4. Pausing deposits into Gloam's old vault on Cloak's site: wait for now.
5. npm 1.0.0 at mainnet launch.

Open: none yet.
