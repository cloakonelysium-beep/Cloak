# Research 17: Cloak's post-quantum roadmap (public draft)

Status: **draft for Bob to edit and publish.** Written Dec 7, 2026. Bob's decision: **don't pause deposits yet**; publish a post-quantum roadmap first and ship it in small updates. Gloam isn't named in the public text (Bob's rule for public posts); the internal notes at the end map each step to the research.

---

## Cloak's post-quantum roadmap

The cryptography behind most of crypto is being questioned faster than expected. On 6 December the Ethereum Foundation said the BN254 curve should be treated as insecure, even against ordinary computers. Further out, quantum computers threaten the elliptic curves under almost every wallet.

We won't pretend we don't see it. This is our plan, in small steps, each shipped and announced on its own. We'll mark each step as it lands.

### Where we stand today
- **Sealed-bid launches don't use BN254.** Bids are locked with hashes, so launches, pools and fees are unaffected.
- **Private balances use BN254 proofs today.** BN254 checks that private transactions follow the rules; it isn't what hides them. Your private history stays private.
- **No attack has been published**, and no forged proof has been seen on any network.
- **Deposit limits cap what any single problem could reach**, and we're keeping them where they are.

### Step 1. Post-quantum sealing for private payments · *on testnet now*
Payments to a private address are sealed twice: once with today's encryption, and once with ML-KEM-768, the new post-quantum standard. Opening one needs both keys, so a payment recorded today can't be opened later by a quantum computer that breaks only the old one. You'll be able to pay and receive with the new post-quantum addresses, and old addresses keep working.

### Step 2. Post-quantum connections · *next*
The connection between your browser and Cloak's site and relay moves to hybrid post-quantum encryption, so traffic recorded today can't be decrypted later.

### Step 3. A quantum-safe private account · *planned*
Today your private account is made from your wallet's signature. We'll add a **passkey** sign-in (Face ID or a fingerprint) whose account keys come from a secret no quantum computer can rebuild, with recovery words as backup. Sign-in with Google or email will also come, for an easier start. Wallet sign-in stays as it is.

### Step 4. Hash-based proofs for private balances · *in design*
The proofs that check private transactions move from BN254 to hash-based proofs: no curve, no trusted setup, and they hold up against both ordinary and quantum computers. Proofs can't be swapped inside a live vault by design, so this means new vaults. We'll publish the design, and a simple in-app way to move your balance privately, before anything goes live. **No rush and no public withdrawal needed.**

### Step 5. Private perps on the same footing · *in design*
Cloaked Perps will launch on hash-based proofs, not BN254.

### Step 6. Contract and owner keys · *later*
Cloak's own contracts move their owner keys to hash-based signatures, and wallets follow when Elysium supports post-quantum accounts.

### What we won't say
We won't call Cloak "quantum-proof". Trades on outside venues and wallets on every EVM chain still rely on today's signatures. We'll be exact about what each step covers.

**Cloak will never ask for your keys, your notes, or a "migration" signature in a DM.** Any move happens in the app at oncloak.xyz, announced here first.

---

## Internal notes (not for publishing)

| Step | Research | Status, Dec 7 |
|---|---|---|
| Today | Notes 08, 09 | Caps held; no new BN254 vaults (V2 vaults and Router V5 not on mainnet). **Deposits stay open (Bob, Dec 7)**, unlike Gloam's front end. Amounts are small and capped (note 08). Set the large-withdrawal alert (note 08, item 4) |
| 1 | Notes 14, 16 | SDK 0.12 on `continuous-innovation` (testnet) and `postquantum`, commit `79ee55e`: poison-memo skip and no-downgrade tests pass (CI session). Mainnet needs cache-free deploys (newer `@noble/hashes`). Public wording: "post-quantum sealing", not "quantum-safe": wallet-made keys |
| 2 | Note 05, item 1 | Unchecked. Test `X25519MLKEM768` on `oncloak.xyz`, `testnet.oncloak.xyz`, `elysium.oncloak.xyz`, `keeper.oncloak.xyz` |
| 3 | Note 15 | Spec only. Open problem: seeds and recovery words |
| 4 | Notes 10, 11, 14 | Gloam: hash-based, checked on chain, no wrapper; Poseidon/tree/`IGloamVault` likely unchanged; proofs tens of KB; no timeline. Cloak: redeploy the private-side contracts against new vault addresses; build the move flow |
| 5 | Notes 12, 13 | Ask Duke whether Gloam's new stack is usable for Cloaked Perps' circuits; Starknet spike as fallback. No BN254 ceremony, no mainnet on BN254 |
| 6 | Note 05, items 6; Cloaked Perps chat (Dec 7) | Hash-based owner signatures are possible in Solidity (gas cost); chain-level post-quantum accounts depend on Elysium |

**Before publishing:**
- confirm step 2's wording, or move it to "planned", until TLS is checked;
- drop step 5 if Cloaked Perps isn't public yet;
- "deposit limits… keeping them where they are" commits the team; make sure it's agreed.
