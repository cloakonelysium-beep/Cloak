# Research 09: Cloak's attack surface if BN254 proofs can be forged, and what changed in Gloam's repo

Status: **research only.** Written Dec 7, 2026. Read from `origin/continuous-innovation` at `65482ae` (Dec 6) and Gloam's `main` at `0a0f27b9` (Dec 7). Follows note 08.

## 1. "Doesn't this only affect the circuits?" No, and here's why

A zero-knowledge system has three parts:

| Part | What it is | Where |
|---|---|---|
| **Circuit** | The rules: "this note is in the tree, its owner knows the secret, amounts add up" | Gloam's Circom files, off chain |
| **Proof system** | How a proof that the rules hold is made and checked: here Groth16 on the BN254 curve, with keys from a trusted setup | snarkJS keys (`.zkey`) and the **verifier contracts** |
| **The contracts that trust the verifier** | The vault pays out when `verifier.verify(proof)` says yes | `ShieldPoolCore`, and every Cloak contract that spends notes |

The circuits are fine: their rules are correct. The problem is the **proof system's curve**. If someone can do discrete logarithms on BN254, they can recover the setup's secret from the public verifying key. With it, they can make proofs the verifier contract accepts **for statements that are false**. The verifier contract can't tell. It calls Ethereum's BN254 pairing precompile (`0x08`), which only checks the maths. The vault then pays.

So the circuits are where the rules are written, but **the contracts are where the money is**. The verifiers are contracts, and every contract that trusts them is exposed.

Gloam's own `DEPLOY.md` says the same about a forgery bug or leaked toxic waste: "nothing in the vault or the guard can block `unshield`. But neither can anything stop the attacker: `unshield` pays while `deposited[asset]` lasts, so it is a race." And: "A forged note can also be made by private `transfer`, unseen until it cashes out."

## 2. Cloak's attack surface, contract by contract (continuous-innovation)

Every `.sol` in `contracts/src`, `contracts-gloam/src` and `contracts-v4/src` was checked for proof verifiers, vault spends, signature checks and precompile calls.

### A. Contracts that move money on a vault proof (forged proof = stolen funds)

| Contract | How a forged proof hurts | Bounded by |
|---|---|---|
| Gloam's vault (`ShieldPoolPoseidon`), `CloakLaunchVault`, `CloakEcosystemVault` (+ `…2` on testnet) | Forged `unshield` takes the asset; forged `transfer` mints fake private notes that cash out later | `deposited[asset]`, which is ≤ the total cap |
| `CloakRouterV4` / `CloakLaunchSwapV4` / `CloakRouterV5`, `CloakGloamBatcherV4` | Swaps funded by a forged unshield: the stolen funds trade out | Same vaults |
| `CloakGloamBids` | Bids paid from forged notes: stolen HYPE buys a launch allocation | Same vaults |
| `CloakGloamReceive` | Shields real money; a box can't be emptied by a forged proof (it uses ECDSA owner keys) | — |
| `CloakGovernor` (testnet only) | Votes and deposits are $CLOAK notes spent by vault proofs. Forged notes mean **fake voting power**, up to the vault's $CLOAK | The vault's private $CLOAK (3.35M today on mainnet, about 0.3% of supply) |

### B. Contracts that grant rights on a proof (forged proof = fake rights, NOT bounded by caps)

| Contract | How a forged proof hurts |
|---|---|
| `CloakFundsGate` (allocation gates) + `GloamFundsCheck` + `GloamFundsVerifierFinal` | "I privately hold ≥ X": any number of fake wallets get into a gated sale's allowlist. No money leaves the vault, so **caps don't limit it** |
| `CloakReceiptCheck` + `GloamReceiptVerifierFinal` | "This payment note is worth ≥ X". The contract checks that the commitment exists, but a forged proof can claim any amount for it. A seller or accountant trusting the receipt is fooled |

### C. Cryptography that is NOT BN254

| Where | Cryptography | Status |
|---|---|---|
| Sealed-bid launches: `CloakAuction`(`Premium`), `CloakFactory`, `CloakPremiumFactory`, drops, `CloakSpotBook`, vesting, fee locker, seeders, `CloakV4Hook`, pools, buyback, burner, trade fee | keccak commitments, no proofs | **Unaffected** |
| Sealed bid contents | drand tlock (BLS12-381), off chain | BLS12-381 is "no longer comfortably safe" (Vitalik, a claim). The risk is early opening, not theft |
| Escrow owner keys: `CloakGloamBids`, `CloakGloamReceive`, `CloakGloamBatcher`, `CloakLaunchSwap`, `CloakGovernor` (`_recover`/`ecrecover`) | secp256k1 ECDSA | No specific warning. Only the general "curves weakened" rumour, which applies to every EVM wallet |
| `CloakConfig.verifier` ("Groth16 verifier every shielded pool uses") | BN254 | Cloak v1's pools; v1 is retired (testnet only). Confirm nothing on mainnet reads it |
| Note sealing and the private account | P-256 (Gloam format `gloamr1`), keys from a wallet signature | Not BN254. See section 4 and note 05 |
| Poseidon commitments and nullifiers | A hash over the BN254 *field* | A hash, not the curve's discrete log, so not affected by this warning |

### D. Off chain
- **SDK and app** prove with Gloam's `.zkey`s through snarkJS. They're correct, just on the weakened curve.
- **Keeper and relay:** they hold a secp256k1 key, submit proofs, and confirm funds-gate entries (`services/keeper/gloamLoop.mjs`). They'd relay forged proofs like any other, because they can't tell either.

**On-chain amounts (Dec 7, block 18,860,809), from note 08:** Gloam's Elysium vault holds 5.47 HYPE, 17.08 USDC, 0.073 KNTQ and 3,346,384 $CLOAK. Cloak's two vaults hold none of those (launch tokens not checked). **Today the biggest unbounded exposure isn't money. It's B: gates and receipts.**

## 3. What changed in Gloam's repo (fetched Dec 7)
- **The repo:** the link in `.gitmodules` is `https://github.com/gloamtrade/gloam`. It fetched in full here (307 commits since Cloak's pin `32ad11e` of Nov 12). It appears in public search results, so it looks public rather than private. If you meant a different, private Gloam repo, give me its URL.
- **No BN254 response yet.** Nothing in the history mentions BN254, curve migration, STARKs for EVM pools or a new ceremony. The only BN254 mentions are the existing README and whitepaper lines ("Groth16 on BN254") and the `DEPLOY.md` incident table.
  - Today's commit `0a0f27b9` (Dec 7) only rewords proof claims per network (who proves on Solana and Starknet).
- **What did change, all on encryption, not proofs:**
  - `93766092` (Dec 3): **post-quantum addresses**, SDK 0.12.0 and MCP 0.13.0.
    - `generateReceiveKey()` now makes **`gloamr2`** keys by default: P-256 plus ML-KEM-768, combined with HKDF-SHA256, using `@noble/post-quantum`.
    - Old `gloamr1` keys keep working and can be upgraded in place.
    - A post-quantum ticket "carries a marker an older reader refuses as corrupt".
    - The app turns the addresses on behind `NEXT_PUBLIC_PQ_ADDRESSES`. (Duke, Dec 7: it's on in production since Dec 3. See note 14.)
  - `e39eb0ac`: `GloamNamesPQ`, so @names can point to post-quantum addresses.
  - `0879ef37` (Dec 2): Elysium lists CLOAK in Gloam's vault (it opens once its queued deposit limit lands).
  - Their incident plan for a forgery (`DEPLOY.md`): close deposits asset by asset (`lowerDepositLimit(asset, 0, 0)`), waive the fee, deploy a new vault (a new trusted setup if the keys are at fault), and users cash out and move. There's no single switch, so they keep the asset list ready.

## 4. New findings for Cloak from Gloam's changes
1. **Cloak can't pay post-quantum addresses.** Cloak's SDK pins `@gloamtrade/sdk` **0.7.0**, and the app and SDK only accept `gloamr1.` (`packages/sdk/src/private/links.ts:350`, `core/gloamPrivate.ts:392`, `apps/web/src/pages/Pay.tsx:53`). Gloam now makes `gloamr2` by default, so paying a new Gloam user from Cloak will fail. Bumping the Gloam SDK to 0.12.x fixes it and brings post-quantum sealing for Cloak's own addresses.
2. **The shared memo board will carry post-quantum tickets.** Check that Cloak's older reader skips tickets it can't open, and doesn't stall the sweep.
3. **Cloak's private account is still derived from a wallet signature.** Gloam's Starknet work derives "keys from the Gloam seed". Note 05's quantum-safe account matches where Gloam is heading.

## 5. What to do, in order (no contract code)
1. **Gates and receipts first:** don't run any gated sale whose allowlist is worth more than a few hundred dollars on `CloakFundsGate` until proofs move off BN254. Say on receipt pages that a receipt is a BN254 proof.
2. **Caps:** queue no raises on Cloak's vaults. Keep the mainnet deploy of the V2 vaults and Router V5 on hold (note 08).
3. **Incident plan:** copy Gloam's `DEPLOY.md` steps for Cloak's two vaults (the asset list ready, `lowerDepositLimit` calls ready from the owner wallet), and set an alert on large vault withdrawals.
4. **Bump the Gloam SDK to 0.12.x** (post-quantum addresses and paying `gloamr2`). That needs a rerun of the end-to-end parts.
5. **The governor stays on testnet** until proofs move. Forged notes could vote.
6. **Ask Gloam:** the proof-system target, the timeline, and whether Cloak's vaults move with theirs (note 08).
7. **Build the "move my private balance" flow**, paired with the quantum-safe account (notes 05 and 08).
