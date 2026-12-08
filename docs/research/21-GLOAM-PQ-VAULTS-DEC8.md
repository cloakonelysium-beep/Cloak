# Research 21: Gloam's post-quantum vault stack (commit `871f795`, Dec 8)

Status: **research only.** Read Dec 8, 2026 from Gloam's public repo, `main` at `871f7951` ("Contracts: post-quantum vault stack, migration router and relay proof cap", #521, 02:21 WAT). This is part 2 of the three-part fix (notes 10, 14, 18).

## 1. In one paragraph
Gloam has **built and tested, but not deployed,** new vaults whose proofs are hash-based instead of Groth16 on BN254, plus a router that moves a note from an old vault to a new one in one transaction. Everything is ready to deploy, with a step-by-step guide (`DEPLOY-PQ.md`), and has been rehearsed on forks of six mainnets, Elysium included. **No network has a post-quantum vault yet:** `contracts/deployments/pq-plan.json` lists `networks: {}`, and the guide's last step is to record each vault there once deployed. The guide says the order is testnets first (Base Sepolia, Ethereum Sepolia, Robinhood testnet, Tempo Moderato), then mainnets (Robinhood Chain, **Elysium**, Tempo, Base, Ethereum, BNB Chain). Gloam's app reopens deposits on a network only once that network's new vault is recorded.

## 2. What's in it

| Piece | What it does |
|---|---|
| **The proof system** (`packages/pq-prover`, "gloam-pq v1") | Spartan with zero-knowledge sumchecks, plus a Ligero-style hiding commitment built on Keccak Merkle trees. No pairings, no trusted setup, no elliptic curve. Written in Rust, compiled to wasm for the browser, and checked by a Solidity verifier |
| **Same circuits, same notes** | The same Circom circuits (shield, transfer, unshield), the same Poseidon over BN254's number field, and the same public inputs in the same order. Only the proof changes. This confirms Duke's word in note 14 section 4 |
| **The new vault** | The live vault's source **unchanged**: on every mainnet its code is the old vault's byte for byte (a fork test checks it). Same fee, same deposit limits (copied from the old vault), same `VaultOwnerGuard` with its 3-day timelock. Only the verifier addresses differ |
| `PQShieldVerifier`, `PQTransferVerifier`, `PQUnshieldVerifier` | The on-chain checkers. They read the circuit data (~258 KB) from 13 data contracts and refuse any data whose hash differs from the one pinned at deploy |
| `PQInputCheck` | In front of each verifier: checks the number of inputs, that every input is in range, and a cap on proof size |
| **`GloamVaultMigrate`**, the move router | Takes a note out of the old vault and puts it into the new one **in one transaction**. The old vault's cash out pays a fresh escrow address tied to that one move, so a copied proof can't send the money anywhere else. If half a move lands alone, anyone can finish it. The relay submits it, so no wallet is linked. **The asset and amount are public**, as on any cash out |
| Relay proof cap | Gloam's relay sends at most 25M gas per transaction on any chain |

## 3. The costs (Gloam's measurements, Dec 8)

| | Old (Groth16, BN254) | New (hash-based) |
|---|---|---|
| Proof size | ~256 bytes | ~60 KB (shield), **~150 KB** (transfer, cash out) |
| Gas, cash out | ~0.33M | ~8.9M |
| Gas, private send | — | ~10.2M |
| Gas, move (old → new) | — | ~6.1M |
| Proving time in the browser (wasm, Apple M5 Pro) | — | 0.16–0.44 s |
| Elysium's per-transaction cap | 32M | every call fits |

Security: about 100.6 bits, proven in the conservative ("unique decoding") regime, with no reliance on unproven conjectures. The design note is explicit about the trade: it chose simple parts it could write three times (Rust, wasm, Solidity) and check line by line, over a smaller proof that needed a large verifier port. In its words, "a verifier bug is worse than BN254".

## 4. What's not there yet
- **Not deployed anywhere**, testnets included (section 1).
- **No outside review is mentioned.** The design note's choice of prover was made on Dec 7 at 00:46 WAT, so the prover went from decision to finished in about a day. It has many tests, including tests that reject bad proofs, and a written security argument term by term. But it's new, unreviewed cryptography carrying real money. This matches Duke's "gas, proving time and an outside review come first" (note 14), and the review hasn't happened yet.
- **Only Gloam's own vaults** are in the deploy plan. Cloak's launch and ecosystem vaults, and the contracts that hold vault addresses (note 18 section 2), aren't in it.
- The funds and receipt verifiers Cloak uses (`GloamFundsVerifierFinal`, `GloamReceiptVerifierFinal`) have no hash-based versions in this commit (note 18, question 1).

## 5. What it means for Cloak
1. **Note 18's plan holds, and is simpler than feared.** Same notes, same Poseidon, same tree, same vault code: Cloak's private-side contracts are **a redeploy with new vault addresses, not a rewrite**. Cloak's launch and ecosystem vaults can be deployed from the same source with the `PQ*` verifiers.
2. **A shared migrator exists** (note 18, question 2): `GloamVaultMigrate`. Cloak's "move my private balance" flow can use it for notes in Gloam's Elysium vault, and the same pattern (or the same contract, if it accepts any old/new pair) for Cloak's own vaults. To check: whether a router is per vault pair.
3. **Moves show amounts, and cost the old fee.** Each move is a public cash out from the old vault, so it pays the old vault's 0.5% cash-out fee unless the owner lowers it to 0 for the move (instant; `DEPLOY-PQ.md` step 9 has the calls). Cloak's own vaults can do the same. The flow should move in standard-size pieces, spread over time (note 18 section 4), and pair with the passkey account (note 20 section 8) so users move once.
4. **The SDK change:** swap snarkJS and the `.zkey` files for Gloam's wasm prover (`prove`, `verify`, the same witness generator Cloak already ships). Proofs are ~150 KB in every relayed call.
5. **The relay and keeper:** ~8.5–10M gas per private action instead of ~0.3–0.5M. Elysium is cheap, but the relay's fee taken "from what each action moves" needs recalculating. Two proofs in one transaction (~20M) still fit under Elysium's 32M, but not under a 25M relay cap like Gloam's. Batch rounds that carry several proofs need splitting (note 18 section 3).
6. **Limit orders** (note 03): stored proofs become ~150 KB each, and are tied to the old vault.
7. **Timing:** Gloam's mainnet order puts Elysium second, after Robinhood Chain and the four testnets. Ask Duke for the Elysium date, and to join the testbed run (note 14) on a testnet before mainnet.

## 6. Questions for Duke
1. When does Elysium's post-quantum vault go live, and will Cloak's testnet get one first for the testbed?
2. Is `GloamVaultMigrate` tied to one old/new vault pair, or can Cloak deploy its own for its launch and ecosystem vaults?
3. Hash-based funds and receipt verifiers: planned?
4. An outside review of `gloam-pq` before mainnet: who and when? Cloak would cite it.
5. Does the memo board carry over to the new vault (note 18, question 3)?

## Sources
Gloam repo at `871f7951`: `DEPLOY-PQ.md`, `contracts/deployments/pq-plan.json`, `contracts/src/pq/GloamVaultMigrate.sol`, `contracts/src/pq/PQInputCheck.sol`, `packages/pq-prover/README.md`, `packages/pq-prover/DESIGN.md`.
