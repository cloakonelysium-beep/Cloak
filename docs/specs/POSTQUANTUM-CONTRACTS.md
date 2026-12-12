# Post-quantum: what Cloak's mainnet contracts need

> **Names (Dec 11).** Written before the post-quantum baseline, under the names of its day. The baseline renames them: `CloakRouterV4`/`CloakRouterV5` → `CloakRouter`, `CloakLaunchVault2` → `CloakLaunchVault`, `CloakEcosystemVault2` → `CloakEcosystemVault`, `CloakGloamBatcherV4` → `CloakBatcher`, `CloakGloamBids` → `CloakBids`, `CloakGloamReceive` → `CloakReceive` (`docs/POSTQUANTUM-MIGRATION.md`, section 1).

Status: **inventory only** (Dec 7, 2026). No contract was deployed or changed, and no transaction was sent. Balances
and owners were read from mainnet with view calls.

The address work (`docs/specs/POSTQUANTUM.md`) protects payment notes. This document is about the contracts. Their
weak point is the zero-knowledge proofs, which run on the BN254 curve.

## The threat, in one paragraph

Every withdrawal, private send and swap from a vault carries a Groth16 proof on BN254, and the vault's verifier checks
it. A large enough quantum computer could break BN254's discrete log. The danger is **forged proofs**: someone could
prove they own notes they don't, and withdraw money that isn't theirs. Privacy isn't the worry here. A Groth16 proof
reveals nothing about its secrets, even to a quantum computer, so past transactions stay private. So the fix is to make
every proof that can move money a post-quantum one, in vaults whose verifiers can't be swapped for a weaker one.

## Bottom line

1. **All the money is in Gloam's vault.** On Dec 7:
   - Gloam's vault held 5.47 HYPE, 17.08 USDC, 0.07 KNTQ and 3,746,384 CLOAK.
   - Cloak's launch vault held only 10.02 ECASH, and nothing else.
   - Cloak's ecosystem vault, the bids, the batcher, the receive contract and the router held nothing.
2. **Cloak's two vaults can't be upgraded, by design.** The VaultOwnerGuard that owns them can never call
   `setVerifier`. That's what stops anyone, Cloak included, from swapping in a fake proof checker. So the post-quantum
   path is new vaults, not upgrades.
   - Both are nearly empty, so this costs almost nothing.
   - The old ones stay up so the ECASH holders can withdraw whenever they like. There's nothing to migrate by force,
     and no admin ever touches anyone's funds.
3. **Nothing gets deployed twice.** Mainnet runs the first generation today: CloakLaunchVault, CloakEcosystemVault and
   CloakRouterV4. The second generation (LaunchVault2, EcosystemVault2, router V5) is on testnet only.
   - The plan is to **not** take the BN254 second generation to mainnet.
   - When Gloam's post-quantum verifiers exist, the second generation is built on them and goes to mainnet once.
   - Router V5 is waiting for its audit anyway.
4. **Cloak's launch side is unaffected.** The factory, auctions, pairs, the v4 hook, drops, spot book, escrow drops,
   vesting, the fee locker and the $CLOAK burner check no proofs. They use keccak commit and reveal and ordinary
   transfers. Quantum computers don't break those the way they break BN254. (Grover only halves the strength of a
   256-bit hash, which leaves plenty.)
   - `CloakConfig` keeps a `verifier` address from Cloak v1. No live contract reads it.
5. **Wallet keys** (secp256k1 signatures on every Elysium account) are a chain-level question for Elysium. Cloak can't
   fix them in a contract.

## Every live mainnet contract

Key:
- **Direct:** checks BN254 proofs itself.
- **Indirect:** works only with a BN254 vault, so it moves when the vault moves.
- **None:** no BN254 involved.

### Gloam's (not Cloak's to change)

| Contract | Address | BN254 | Holds funds now | What post-quantum needs |
|---|---|---|---|---|
| Gloam's vault (ShieldPool) | `0x89d3…2164` | Direct (Groth16 unshield and shield verifiers) | **Yes, everything above** | Gloam's plan. See the questions below |
| Gloam's unshield verifier | `0x2905…FcEf` | Is BN254 | No | Replaced by Gloam |
| Gloam's shield verifier | `0xAEB8…0016` | Is BN254 | No | Replaced by Gloam |
| Poseidon2 | `0x62c4…3457` | A hash over BN254's field. Not broken by quantum computers the same way, but tied to the circuits | No | Follows Gloam's circuits |
| Memo board | `0xb99d…075a` | None (stores bytes) | No | Nothing. Already carries post-quantum tickets |

### Cloak's, on Gloam's side

| Contract | Address | BN254 | Holds funds now | What post-quantum needs |
|---|---|---|---|---|
| CloakLaunchVault | `0x8490…1726` | Direct, with Gloam's verifiers | 10.02 ECASH | New vault on the new verifiers. The old one stays up for withdrawals |
| its VaultOwnerGuard | `0x025b…7a51` | None | No | A new guard for the new vault |
| CloakEcosystemVault | `0x5ab0…046d` | Direct, with Gloam's verifiers | Nothing | New vault (the second-generation design) on the new verifiers |
| its VaultOwnerGuard | `0xcea1…a41` | None | No | A new guard |
| CloakFundsGate | `0xdcd4…7d91` | Direct (its own Groth16 funds verifier) | No | New circuit and verifier, then a new gate |
| funds verifier | `0x28ee…3881` | Is BN254 | No | Replaced |
| CloakReceiptCheck | `0x3909…efb9` | Direct (its own Groth16 receipt verifier) | No | New circuit and verifier, then a new check |
| receipt verifier | `0x284d…3d71` | Is BN254 | No | Replaced |
| CloakRouterV4 | `0x13de…03b3` | Indirect (fixed to the three vaults) | No | Replaced by router V5 on the new vaults |
| trade fee | `0xb6aa…5094` | None | Fees pass through | Kept, or redeployed with router V5 |
| CloakLaunchSwapV4 | `0xa0ae…7818` | Indirect (fixed to the launch vault) | No | Replaced with the new launch vault |
| CloakGloamBatcherV4 | `0xabc1…b16a` | Indirect | Nothing between rounds | New one on the new vaults |
| CloakGloamReceive | `0xe2a8…ef9e` | Indirect (forwards into the vaults) | Nothing | New one on the new vaults. Receive addresses come from it, so the app changes them |
| CloakGloamBids | `0x0334…1758` | Indirect | Nothing (no live auction) | New one on the new vaults |

### Cloak's launch side (no BN254)

| Contract | Address | Notes |
|---|---|---|
| CloakConfig | `0xbf9d…3080` | Unused v1 `verifier` field only |
| CloakFactory | `0x01Bb…fB12` | Launches, sealed bids by commit and reveal |
| v4 hook | `0x0df8…2a80` | Fees and pool rules |
| Drop factory, spot book, escrow drop factory | `0x6b10…0ca3`, `0x6c3e…12d7`, `0xa995…d7d9` | Commit and reveal |
| $CLOAK burner | `0x93a7…48f9` | Burns, no proofs |

## Order of work, when Gloam's post-quantum verifiers exist

1. **On testnet:**
   - Build the second-generation vaults (LaunchVault2, EcosystemVault2) on Gloam's new verifiers and hash.
   - Then FundsGate and ReceiptCheck on new circuits.
   - Then router V5, the batcher, receive and bids on top.
2. **Rehearse it all** on a mainnet fork, with real proofs.
3. **The outside audit**, which router V5 was waiting for anyway.
4. **Mainnet, with Bob's approval:**
   - Deploy once.
   - Point the app at it.
   - Leave the old Cloak vaults up for withdrawals only. The app can show "move to the new vault" to anyone holding
     something there.
   - Lower the old vaults' deposit limits to zero. `lowerDepositLimit` goes through the guard instantly, so new money
     only goes into the new vaults.
5. **Gloam's vault:** wherever Gloam's post-quantum vault lives, the app shields there, and users move by withdrawing
   from the old one and shielding into the new one. Gloam may give a better path. See the questions below.

## Until then

- No second-generation BN254 contracts on mainnet. That means no router V5, LaunchVault2 or EcosystemVault2 there.
- No new mainnet contracts that check BN254 proofs.
- Whether Cloak pauses its mainnet shields, as Gloam did on its own sites, is Bob's decision (decision 4 in
  `docs/specs/POSTQUANTUM.md`).

## Questions for Gloam

These are for Cloak to plan around Gloam's work, not to second-guess it.

1. **The new proof system.**
   - Which one replaces Groth16 on BN254?
   - Roughly what does a withdrawal or transfer cost in gas to verify? Cloak's relay pays it, so it sets our budget.
2. **The note format.**
   - Do commitments, nullifiers and the Poseidon2 tree stay the same?
   - Can notes made today be spent with the new proofs, or does everyone withdraw and re-shield?
3. **The vault.**
   - Will the current vault (`0x89d3…2164`) get new verifiers through its 3-day change timelock, or is it a new vault?
   - Is Gloam's vault owner (`0x268D…FAf5`) able to call `setVerifier` after setup, or is it locked like Cloak's guard?
4. **Migration.**
   - If it's a new vault, will there be a way to move a note from old to new without going public (a bridge proof),
     or is it withdraw and re-shield?
   - How long will the old vault stay open for withdrawals?
5. **The other circuits.**
   - Cloak's funds gate and receipt check use Gloam's funds and receipt circuits. Will those get post-quantum versions
     with verifier contracts?
   - Same question for the shield circuit.
6. **Timing.**
   - Is there a rough window, and will there be a testnet deployment Cloak can build against first?
   - Cloak would like to ship its second-generation contracts once, on the new verifiers.
7. **Deposits.**
   - Is the pause on Gloam's own sites meant as guidance for integrators like Cloak?
   - Is there a size or condition after which Gloam would rather integrators pause too?
8. **Copies of Gloam's vault.**
   - Cloak runs two vaults with Gloam's code and keys (launch and ecosystem).
   - When the new verifiers ship, may Cloak deploy them in its own vaults the same way?
   - Is there anything Gloam would want reviewed?
