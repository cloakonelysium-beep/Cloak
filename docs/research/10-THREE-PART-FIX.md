# Research 10: the three-part fix (theft, reading, account takeover)

Status: **research only, nothing built.** Written Dec 7, 2026. Bob asked whether moving to hash-based proofs removes both the Ethereum Foundation danger and Gloam's quantum danger, and whether contracts must be redeployed. Follows notes 05, 08 and 09. Contract facts are read from `origin/continuous-innovation` (Dec 7).

## 1. Three dangers, three different fixes

Hash-based proofs fix **one** danger, in both its forms. Two more are separate, and each has its own fix.

| # | Danger | What's lost | What breaks it | Fixed by | Who does it |
|---|---|---|---|---|---|
| 1 | **Forged proofs**: someone makes a valid-looking withdrawal with no note, emptying the shared vault | **Money** (every user in the vault) and fake gate entries and receipts | **Ordinary computers, possibly now** (EF warning on BN254, claimed); **quantum computers, later** | **Hash-based proofs (STARKs)**: no curve, no trusted setup, no "toxic waste" to rebuild | Gloam (the vault engine); Cloak redeploys its private side (section 2) |
| 2 | **Envelopes opened later**: payment messages (note sealing) saved now and opened by a future quantum computer | **Privacy**: who paid whom, how much | Quantum computers, later; the saving happens **now** | **ML-KEM-768 + P-256 sealing** (`gloamr2` addresses) | Gloam shipped it Dec 3 (SDK 0.12.0). **Cloak must adopt it**: bump `@gloamtrade/sdk` from 0.7.0, accept `gloamr2.` addresses |
| 3 | **Private account rebuilt from the wallet**: Cloak makes a private account from one wallet signature, so whoever gets the wallet key gets the account | **Money and privacy** of that one user | Quantum computers, later (a wallet's public key is on chain); a stolen wallet key, **today** | **A quantum-safe private account**: keys from a seed or passkey, never from a wallet signature | **Cloak alone**; this is how Cloak derives accounts (`gloamKeysFromSignature`) |

**Hash-based proofs don't touch #2 or #3.** They fix proofs only. Envelopes are a separate lock (P-256), and the account is a separate design choice. All three are needed before Cloak's private side can be called safe from both warnings.

Not on this list, because no app fixes it alone: **wallets and owner keys** (secp256k1). That moves when Elysium adopts post-quantum accounts (note 05, item 6).

## 2. Part 1 in detail: hash-based proofs need new contracts

**It's a redeploy, not an upgrade.**
- Gloam's `VaultOwnerGuard` never lets a vault's verifier be swapped, by design. `CloakLaunchVault` takes its verifier in its constructor.
- *(Update Dec 7: Duke now says Poseidon, the notes, the tree and `IGloamVault` most likely stay the same, so this is most likely a redeploy, not a rewrite; vault addresses still change and notes still move. See note 14 section 4.)*
- Hash-based proof systems work over different number fields (not BN254's), so the Poseidon commitments likely change too. That means **a new note tree**, so notes can't carry over. *(To confirm with Gloam.)*
- So: **new vaults, and every user moves their balance across.**

**What must be redeployed** (checked on `continuous-innovation`: each has the vault or verifier address fixed at deploy, `immutable`):

| Contract | Fixed address it holds |
|---|---|
| Gloam's vault | Its verifier (Gloam deploys it) |
| `CloakLaunchVault`, `CloakEcosystemVault` (+ `…2`) | Verifier; `CloakEcosystemVault` also holds `launchVault` |
| `CloakRouterV4` (in `CloakLaunchSwapV4.sol`), `CloakRouterV4Montra` | Launch, Gloam and ecosystem vaults, through the constructor |
| `CloakRouterV5` | `gloamVault`, `launchVault2`, `ecosystemVault`, `ecosystemVault2` |
| `CloakLaunchSwap`, `CloakLaunchSwapV4` | `vault` / `ecosystemVault` |
| `CloakGloamBatcher`, `CloakGloamBatcherV4` | `vault`, `hypeVault` |
| `CloakGloamBids` | `vault` |
| `CloakGloamReceive` | `vaultA`, `vaultB` |
| `CloakGovernor` (testnet) | `vault` |
| `CloakFundsGate`, `GloamFundsCheck`, `CloakReceiptCheck` | A BN254 `verifier` (and `vault` for `GloamFundsCheck`) |
| `GloamFundsVerifierFinal`, `GloamReceiptVerifierFinal` | Are the BN254 verifiers; replaced by hash-based ones |

**Untouched:** sealed-bid launches (`CloakAuction`, factories), the v4 hook, pools, LP lock, drops, vesting, fees, buyback. None use BN254 proofs. Launches keep running through the whole move.

**Redeploy or rewrite?** If Gloam's new vault keeps the same interface (`IGloamVault`), most of these are a redeploy with new addresses. If the interface changes (proof format, public inputs, a new tree), the private-side contracts need code changes first. **Ask Gloam.**

## 3. Order of work

| When | Part | Step |
|---|---|---|
| **Now** | 2 | Bump the Gloam SDK to 0.12.x: pay and receive `gloamr2` addresses, seal Cloak's own memos with ML-KEM. Check that the memo sweep skips tickets an older reader can't open. Rerun the end-to-end parts |
| **Now** | 1 | Deploy nothing new on BN254: hold `CloakLaunchVault2`, `CloakEcosystemVault2`, `CloakRouterV5`. Keep caps where they are. No valuable gated sales on `CloakFundsGate` |
| **Now** | 1 | Ask Gloam: target proof system, timeline, whether Poseidon and the tree change, whether `IGloamVault` stays the same, whether Cloak's vaults move with theirs |
| **Next** | 3 | Build the quantum-safe private account (seed or passkey, with backup and recovery: `docs/specs/BROWSER-RECOVERY.md`) |
| **Next** | 1 + 3 | Build **"Move my private balance"**: notes leave the old vault privately (through an escrow and the relay, in pieces) and land in the new vault, **in the new quantum-safe account** |
| **When Gloam's hash-based vaults land** | 1 | Redeploy the private-side contracts in section 2 **once**, against the new vaults. Users move **once** |

**The key point:** do parts 1 and 3 as **one migration**. Users move their balance one time, into new vaults (no forged proofs) and into a new account (no wallet-derived keys). Doing them separately means asking every user to move twice.

## 4. What we can say once all three are done
"Cloak's private balances use hash-based proofs (no trusted setup, no elliptic curve), payment messages are sealed with ML-KEM-768, and private accounts aren't derived from wallet signatures. Wallets themselves still use Elysium's signatures, which move when the chain does."

Until then, don't say "quantum-safe" or "quantum-proof" about the private side.
