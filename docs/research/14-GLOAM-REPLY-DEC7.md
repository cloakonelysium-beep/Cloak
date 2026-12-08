# Research 14: Duke's reply (Dec 7), checked against Gloam's code, and what it means for Cloak

Status: **research only, nothing built.** Duke answered the message in note 11 on Dec 7. Each claim below is marked **checked** (matches Gloam's repo, `main` at `0a0f27b9`) or **his word** (can't be checked from code).

## 1. The post-quantum SDK (0.12)

| Duke said | Status |
|---|---|
| Not experimental: on in the app since Dec 3; the SDK makes `gloamr2` by default; `postQuantum: false` keeps `gloamr1` | SDK default and option **checked** (`packages/sdk/src/receiveTag.ts:321–324`). The app is gated by `NEXT_PUBLIC_PQ_ADDRESSES` in code (`app/src/lib/receiveTag.ts:55`); that it's **on in production** is **his word**. This corrects note 09, which read the flag as "behind a flag" |
| **No outside review**, only their own tests | His word, and stated plainly. See section 3 for why this is acceptable |
| `@noble/post-quantum` pinned to exactly **0.7.1** in SDK, app and MCP | **Checked** (all three `package.json`) |
| Combiner: HKDF-SHA256 over the ML-KEM secret then the ECDH secret, label `gloam-pay-to-tag-v2`, info = ephemeral P-256 key, payee's P-256 key, SHA-256 of the ML-KEM ciphertext | **Checked** (`receiveTag.ts:18–23,54`; empty salt) |
| The ML-KEM public key isn't bound separately because ML-KEM hashes it into its secret | **Correct.** In FIPS 203 the shared secret is derived with H(encapsulation key). ML-KEM's secret does *not* include the ciphertext, which is why hashing the ciphertext into the info matters, and they do. This matches the usual hybrid design (X-Wing style) |
| `gloamr2` is final: prefix, 65-byte P-256 point, 1,184-byte ML-KEM key; any change gets a new prefix | Layout **checked** (`receiveTag.ts:6`); "final" is his word, and the versioned prefix makes it credible |
| Older readers skip post-quantum tickets; only RPC errors stop a scan; sweep never parses memos | Classic tickets start with their key length (`0x005b`), post-quantum ones with `0xff 0x02`, so a classic reader "refuses a post-quantum one as corrupt rather than misreading it" (**checked**, `receiveTag.ts:26–28`). The scan and sweep behaviour of 0.7.0 is **his word**; Cloak's e2e can confirm |
| 0.12 seals a classic ticket when paying a `gloamr1` address | His word; consistent with the code keeping both formats |
| Sizes: `gloamr2` 1,674 characters (vs 130); memo 852 → 2,268 bytes, cap 3,155; `postMemo` ~45k → ~80k gas (102k at the cap); the vault transfer is unchanged | His measurements; the address size matches the layout |
| Short `/r#` links only for `gloamr1`; `gloamr2` uses a long `#to=` link; QR codes over 600 characters switch to a denser, low-error-correction code | His word |
| **The ML-KEM key has its own random 64-byte seed**, not derived from P-256 or the wallet, kept in the encrypted recovery backup | **Checked** (`MLKEM_SEED_LENGTH = 64`; `app/src/lib/receiveTag.ts` backs up "every receive key", including "its ML-KEM half") |
| Two devices that upgrade separately get different `gloamr2` addresses until their backups merge | Consistent with a random seed; the app reuses the backup's key when it has one (`receiveTag.ts:287,325`) |

**Also found:** Gloam's recovery backup (`app/src/lib/embeddedRecovery.ts`) is keyed by a **passkey (WebAuthn PRF)** for Gloam's embedded (Turnkey) wallets, because Turnkey could rebuild a key made from those wallets' signatures. A wallet-signature backup is offered only where a passkey can't be made, with a warning. That's the design in note 05's private-account spec, already shipped by Gloam.

## 2. BN254

- **No written plan and no timeline.** He wouldn't give a date he can't stand behind.
- Confirmed:
  - proof checkers can't be swapped, so the move means new vaults and notes moving over;
  - old Groth16 proofs leak nothing later;
  - **hash-based**, staying zero-knowledge, and **no BN254 wrapper** on chain;
  - a change of field likely replaces Poseidon-over-BN254 and the depth-20 tree, so a new tree and a migration;
  - moving Gloam's and Cloak's vaults together makes sense;
  - he wants to keep `IGloamVault` the same but can't promise it.
- Agrees with holding caps and deploying no new BN254 vaults.
- **Yes to the testbed** (Cloak's testnet and e2e suite); he'll bring Cloak in when there's something to run.

## 3. What this means for Cloak

### Paying `gloamr2`: do it now
- Cloak's users can't pay new Gloam addresses today. Bumping `@gloamtrade/sdk` 0.7.0 → 0.12 fixes that.
- **The missing outside review is not a reason to wait.** It's a hybrid: a payment is opened only with **both** secrets. If the ML-KEM code had a bug, the P-256 half still protects it as well as today. The combiner itself checks out (section 1).
- Work:
  - accept `gloamr2.` where only `gloamr1.` is accepted today (`packages/sdk/src/private/links.ts:350`, `core/gloamPrivate.ts:392`, `apps/web/src/pages/Pay.tsx:53`);
  - long `#to=` links and dense QR codes on the Pay and link pages;
  - ~35k more gas per post-quantum memo on the relay (cheap on Elysium);
  - rerun e2e, including the sweep with post-quantum tickets on the memo board.

### Cloak's own `gloamr2` addresses: needs the private-account work first
**This is the important finding.**
- Cloak makes every key **deterministically from one wallet signature** (`gloamKeysFromBytes`), so nothing needs backing up.
- Gloam's ML-KEM key comes from a **random seed that must be stored and backed up.**
- If Cloak instead derived the ML-KEM seed from the wallet signature, the quantum protection would be **only as strong as the wallet**. A quantum computer that recovers the wallet's key from its on-chain public key could rebuild the ML-KEM key too. The "post-quantum" sealing would protect nothing against the very attacker it's meant for.
- So **real post-quantum receiving in Cloak depends on note 05's private-account spec**: a random secret kept by a passkey (PRF), the way Gloam already backs up its embedded wallets. Until then, Cloak can pay `gloamr2` and keep receiving on `gloamr1`.
- Plan for the two-device effect: a user may have more than one `gloamr2` address until backups merge, so scanning must try every receive key the account has.

### BN254: don't plan around Gloam's date
- With no timeline from Gloam, nothing in Cloak's plan should wait on it.
- Caps stay held, and no new BN254 vaults.
- **Cloaked Perps' proof system is Cloak's own decision** (note 13). It shouldn't wait for Gloam either.
- Joining the testbed and the joint migration stays the plan for Cloak's Gloam-engine vaults.

### Questions back to Duke (short)
1. For browser-wallet users, the recovery backup is keyed by a wallet signature, so their ML-KEM seed is only as safe as that wallet against a quantum attacker. Is a passkey backup planned for them too?
2. Is an outside review of the post-quantum code scheduled? Cloak would cite it.
3. When `IGloamVault` is settled, can Cloak see the draft interface early?

## 4. Update: Gloam's stance on BN254 (Duke, later on Dec 7)

**What changed since his first reply (section 2):**

| | First reply | Update |
|---|---|---|
| Urgency | No written plan | "Not a someday problem": the EF says BN254 can't be trusted against ordinary computers |
| Direction | Heading hash-based | **Hash-based proofs checked straight on chain**, zero-knowledge, **no curve wrapper** at the end |
| Poseidon, notes, tree | "If we change field, Poseidon over BN254 and the depth-20 tree likely get replaced" | **Most likely stay the same** |
| `IGloamVault` | Wants to keep it, can't promise | **Most likely stays the same** |
| Proof size | — | **Tens of KB** (vs ~256 bytes today) |
| Vaults | New vaults, notes move over | Same: **vault addresses change**, notes move |
| Timeline | None | None. **Gas, proving time and an outside review come first** |
| Cloak | Hold caps, no new BN254 vaults; move together; yes to the testbed | Same: "your notes sit in our Elysium vault, so we'd move together" |

All of this is **his word**; none of it is in Gloam's repo yet (checked Dec 7, `main` `0a0f27b9`: no proof-system work).

**Reading it technically:** keeping Poseidon over BN254's field means the hash-based proof would work over **BN254's scalar field**, not the small fields most STARKs use. That's sound: it uses the field, not the curve, so the curve's weakness doesn't apply. It's also less common, which is probably why gas, proving time and the review come first. Worth asking which stack and which hash the proof's Merkle commitments use.

### What it changes for Cloak
1. **Less contract work (note 10).** With `IGloamVault`, Poseidon and the note format the same, Cloak's private-side contracts are most likely a **redeploy with new vault addresses, not a rewrite**. The list in note 10 section 2 still has to be redeployed: every one holds a vault or verifier address fixed at deploy.
2. **Users still move, but more simply.** Vault addresses change, so notes still move from the old vault to the new one (the "move my private balance" flow, note 10). Same note format means the same SDK code on both sides.
3. **Bigger proofs.** Tens of KB per proof affects:
   - relay calldata and gas on Elysium (cheap, but measure);
   - **pre-made proofs for private limit orders** (note 03): the keeper stores tens of KB per order instead of ~256 bytes;
   - batch rounds and anything that bundles several proofs in one transaction;
   - proving time in the browser.
4. **Cloaked Perps (note 13) may not need Starknet after all.** If Gloam's hash-based, on-chain-checked proofs work for Circom-style circuits with Poseidon over BN254's field, Cloaked Perps could use **the same stack** for its four circuits and stay on Elysium. It would keep private leverage, which the Starknet redesign loses, and skip its own ceremony. **Ask Duke whether the stack will be usable for other circuits.** Until he answers, the Starknet spike stays the fallback.
5. **Nothing changes in what Cloak does now:** caps held, no new BN254 vaults, the SDK 0.12 upgrade goes ahead (note 16), and the testbed offer stands.

### Questions back to Duke
1. Which proving stack and field, and which hash commits the proof (Poseidon or keccak)?
2. Will Cloak be able to use the same stack and on-chain checker for its own circuits (Cloaked Perps: four Circom circuits, Poseidon, depth-20 tree)?
3. A rough on-chain check cost in gas, once measured, and browser proving time.
4. Will the move include a shared "move my notes" flow in the SDK, so Cloak and Gloam users move the same way?

## 5. Gloam's commits on Dec 7 (read at `c7fc3ef8`)

| Commit | What it does |
|---|---|
| `c7fc3ef8` (17:02) | **Pauses new deposits into Gloam's EVM vaults**, in the app, the bring-in API and the hosted MCP (`app/src/lib/depositsPause.ts`). **Front end only:** "Nothing on chain changed: the limits are as they were." Private payments, swaps and cash out keep working for money already inside. Solana, Starknet and testnets stay open. Reopened with `NEXT_PUBLIC_DEPOSITS_OPEN=1` |
| `2234cfa3` (14:59) | The Dec 3 post-quantum blog post now says BN254 is unsafe today, so "we're moving the vaults to hash-based proofs now", and "we'll publish the design, and how balances move to the new vaults, before it goes live" |
| `ad90900b` | A **next vault** with the fixes from the Kann audit report (`ShieldPoolCore2`, `DualProofVerifier2`, …). Not deployed, not audited, and **not to be deployed as is**: "it checks the same BN254 Groth16 proofs… the next live vault has to use a hash-based proof system" |
| `d197d7f3` | A crypto review. Two fixes matter to Cloak's SDK 0.12 work (note 16): **a broken memo posted to an address used to be able to stop payments landing** (now skipped); and **when a post-quantum read of a name fails, the payment stops instead of silently sealing to `gloamr1`** (no downgrade) |
| `e0ca69a6` | Sign-in is **one button**, whose sheet offers email, Google, Apple, passkey and a browser wallet. A model for note 15's sign-in screen |

### What the pause means for Cloak
- **Cloak still sends new money into Gloam's Elysium vault and its own Gloam-engine vaults:** the Shield page, receive boxes (`CloakGloamReceive`), card payments landing in a receive address, and swaps and rounds whose output lands as new notes. **Gloam's own app has stopped doing that on mainnet.** Cloak's app continuing would put new money behind BN254 that Gloam itself is now keeping out, and it's Gloam's vault.
- **Gloam's pause is front end only.** The vault still accepts deposits from any contract or app, Cloak's included. Only `lowerDepositLimit` on chain would really stop them.
- **Recommendation (Bob's call):**
  - mirror the pause in Cloak's app and relay on mainnet: no new shielding;
  - private sends, swaps of money already inside, and cash out keep working;
  - receive boxes hold incoming payments in the box (or let the owner take them out publicly) instead of shielding them;
  - tell Duke, so the two apps say the same thing;
  - for Cloak's own vaults, the owner wallet can lower deposit limits on chain (instant), which is a real stop rather than a front-end one.
