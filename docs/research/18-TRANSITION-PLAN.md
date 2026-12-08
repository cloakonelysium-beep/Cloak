# Research 18: the move to hash-based vaults, contract by contract, and what can ship now

Status: **research only, nothing built.** Written Dec 7, 2026. Bob asked: if Gloam gets hash-based proofs working, what's Cloak's plan, which contracts get redeployed, what changes; and does "don't ship new contracts to mainnet" apply to everything on `continuous-innovation` (the buyback and so on)?

Based on Duke's update (note 14, section 4):
- hash-based proofs checked on chain;
- **Poseidon, the notes, the tree and `IGloamVault` most likely unchanged**;
- proofs tens of KB;
- **new vault addresses**, notes move over;
- no timeline.

Contract facts read from `origin/continuous-innovation` and `deployments/elysium-mainnet-*.json` (Dec 7).

## 1. Does "don't ship" apply to everything? No

**Duke's advice is narrow:** don't deploy **new BN254 vaults**, and hold caps. Most of Cloak's contracts never touch a vault or a proof, and can ship as normal.

The sort below is mine: I searched every `.sol` in `contracts/src`, `contracts-gloam/src` and `contracts-v4/src` for vault addresses, verifiers and note spends.

### Safe to ship: no BN254, no vault address
| Contract | Why it's safe |
|---|---|
| `CloakBuyback` | No owner, fixed splits; only imports pool *types* from Gloam's swap file, holds no vault |
| `CloakBurner` | Already on mainnet; no vault |
| `CloakAuction`, `CloakAuctionPremium`, `CloakFactory`, `CloakPremiumFactory`, `CloakPremiumConfig` | Sealed-bid launches: keccak commitments, no proofs |
| `CloakDrop`, `CloakDropPremium`, `CloakEscrowDrop`, `CloakEscrowDropPremium`, `CloakSpotBook`, `CloakVesting`, `CloakFeeLocker` | No vault, no proofs |
| `CloakV4Hook`, `CloakV4Market`, `CloakV2Market`, `CloakSeeder`, `CloakRamsesSeeder` | Public pools and markets |
| `CloakTradeFee`, `CloakRouterSettings`, `CloakRoutePools`, `CloakDelayed`, `CodeStore`, `CloakWHYPE`, `CloakToken`, `CloakPair` | Settings, fees and helpers; no vault |
| `CloakQuoterV5` | Read-only quotes (imports pool types only). Harmless, but only useful with `CloakRouterV5` |
| `CloakLaunchpadCheck` | Answers `CloakEcosystemVault`'s "did this launchpad make this token?"; holds no vault itself. Only needed with `CloakEcosystemVault2` |

### Hold: new BN254 vaults (Duke's advice)
| Contract | Note |
|---|---|
| `CloakLaunchVault2`, `CloakEcosystemVault2` | New BN254 vaults: they'd hold money behind the weak curve and need moving again. Keep on testnet |

### Ship only if it's worth deploying twice: contracts that hold a vault address forever
These add no new BN254 risk of their own (the vaults' caps bound it), but **each has a vault or verifier address fixed at deploy (`immutable`), so it must be redeployed when the vaults move.** Shipping a new one now means paying for, testing and announcing it twice.

| Contract | Holds |
|---|---|
| `CloakRouterV5` | `gloamVault`, `launchVault2`, `ecosystemVault`, `ecosystemVault2` (it also expects the V2 vaults, which are on hold) |
| `CloakRouterV4Montra` | Launch, Gloam and ecosystem vaults |
| `CloakV2PairSwap` | A vault (built on Gloam's `GloamVaultSwap2` escrow) |
| `CloakGovernor` | `vault` (testnet only; also on hold because forged notes could vote, note 09) |
| New versions of the batcher, bids, receive boxes, funds gate or receipt check | Same reason |

**Recommendation:** ship the first group freely (the buyback included). Hold the V2 vaults. Ship a vault-bound contract only when users need it before the move. It will work, but it will be redeployed.

## 2. What's on mainnet today that the move touches
From `deployments/elysium-mainnet-gloam.json` and `-gloak.json`:

| Mainnet contract | What happens at the move |
|---|---|
| Gloam's vault (`gloamVault`), its `verifier`, `shieldVerifier`, `poseidon`, `memoBoard` | **Gloam deploys** the new vault and verifiers. Whether the memo board and Poseidon contract carry over is Gloam's call (same Poseidon, so likely yes for Poseidon) |
| `launchVault` + `launchVaultGuard` | **Redeploy** on Gloam's new engine with the hash-based verifiers; a new guard; admit the existing factories again |
| `ecosystemVault` + `ecosystemVaultGuard` | **Redeploy**, same |
| `launchSwapV4` / `router` (`CloakRouterV4`) | **Redeploy**: holds the three vault addresses |
| `batcherV4` (`CloakGloamBatcherV4`) | **Redeploy**: holds `vault`, `hypeVault` |
| `bids` (`CloakGloamBids`) | **Redeploy**: holds `vault`. Seats are CREATE2 from this contract, so **new seats get new addresses**. Open seats finish on the old one |
| `receive` (`CloakGloamReceive`) | **Redeploy**: holds `vaultA`, `vaultB`. **Receive-box addresses are derived from this contract, so every user's receive address changes.** Old boxes keep shielding into the old vaults (section 4) |
| `fundsGate`, `fundsVerifier` (`CloakFundsGate`, `GloamFundsCheck`, `GloamFundsVerifierFinal`) | **Redeploy** with Gloam's hash-based funds verifier (needs Gloam to make one) |
| `receiptCheck`, `receiptVerifier` (`CloakReceiptCheck`, `GloamReceiptVerifierFinal`) | **Redeploy** with Gloam's hash-based receipt verifier (same) |
| `factory`, `v4Hook`, `vestingDeployer`, drops, spot book, burner, `tradeFee`, treasury, fee recipients | **Unchanged** |

**If `IGloamVault` stays the same (Duke's expectation), this is a redeploy with new addresses, not new code.** If it changes, the router, batcher, bids, receive and gate contracts need code changes first.

## 3. What changes off chain
| Part | Change |
|---|---|
| **SDK** | New vault addresses per network. New prover (hash-based, from Gloam's SDK) in place of snarkJS and the `.zkey`s. Proofs of tens of KB in every call that carries one. Note and tree code unchanged if Poseidon and the tree stay |
| **Relay** | Calldata of tens of KB per proof: gas estimates and the fee taken from each action. Check Elysium's max transaction size for calls that carry several proofs (rounds, batched sends) |
| **Keeper** | Batch rounds per vault; funds-gate confirmations; any stored proofs (limit orders, note 03) are tens of KB each and **made for the old vault: they stop working** |
| **App** | Proving time in the browser (measure; may need a progress step or a worker); the move screen; new receive addresses; old links |
| **Indexing and stats** | The DefiLlama adapters (`defillama/…/cloak`), the volume page and any dashboard reading vault addresses |
| **Docs and deployment records** | New `deployments/elysium-mainnet-*.json`; `SECURITY.md`; the site's contract list |

## 4. The move, step by step
**0. Before Gloam is ready (now):**
- hold caps, no new BN254 vaults;
- **make every vault address configurable** in the SDK, app, relay and keeper (one switch per network);
- build the **"move my private balance"** flow on testnet between the existing vaults;
- list every receive box, seat and stored proof that points at today's contracts.

**1. Testbed (Duke brings Cloak in):**
- Gloam's hash-based vault on testnet;
- deploy Cloak's new launch and ecosystem vaults on the same engine, then redeploy the router, batcher, bids, receive, funds gate and receipt check against them;
- switch the SDK, relay and keeper to the new prover;
- run `e2e-gloam` end to end, and measure gas, proof size and proving time.

**2. Mainnet deploy, new vaults closed to the public:**
- deploy the same set on mainnet;
- caps set low; guards in place; factories admitted.

**3. Cutover day:**
- **close deposits on the old vaults on chain** (`lowerDepositLimit(asset, 0, 0)`, instant) and open the new ones. Old vaults keep paying out, so nobody is trapped;
- the app shows new vaults for everything new;
- **receive boxes:** new users and new links get new boxes. Old boxes can't be pointed elsewhere (their vaults are fixed), so the app tells each owner their new receive address, and the relay stops shielding old boxes into the old vault: payments wait in the box for the owner to sweep to the new vault.

**4. Users move:** "Move my private balance" spends notes in the old vault and deposits them in the new one, through the relay, in pieces and spread over time so amounts and timing don't link. Ask Gloam whether there'll be a **shared migrator** (one transaction that withdraws from the old vault and deposits into the new) so Cloak and Gloam users move the same way. Pair it with the quantum-safe account (note 15) if that's ready, so users move once.

**5. Retire:**
- old vaults stay open for withdrawals indefinitely;
- open seats on the old bids contract finish or time out there;
- remove old addresses from the app once balances are near zero.

**Privacy during the move:** every move is a withdrawal from one vault and a deposit into another. A big balance moved in one go is easy to link. The flow should move in standard-size pieces with gaps, as Cloak's batch rounds already do.

## 5. Questions for Duke (add to note 14's list)
1. Will Gloam ship hash-based versions of the **funds** and **receipt** verifiers, or only the vault's?
2. A **shared migrator contract** or SDK flow for moving notes old → new vault?
3. Does the **memo board** carry over, or does a new vault get a new one?
4. The maximum proof and transaction size on Elysium with tens-of-KB proofs, for calls carrying several proofs (rounds, batched sends).
