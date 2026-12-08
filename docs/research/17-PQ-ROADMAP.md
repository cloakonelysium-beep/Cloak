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

Our plan has three parts. Each ships in small updates, announced on its own.

### Part 1. Post-quantum sealing for private payments · *on testnet now*
Payments to a private address are sealed twice: once with today's encryption, and once with ML-KEM-768, the new post-quantum standard. Opening one needs both keys, so a payment recorded today can't be opened later by a quantum computer that breaks only the old one. You'll be able to pay and receive with the new post-quantum addresses, and old addresses keep working.

### Part 2. Hash-based proofs for private balances · *in design*
The proofs that check private transactions move from BN254 to hash-based proofs: no curve, no trusted setup, and they hold up against both ordinary and quantum computers. Proofs can't be swapped inside a live vault by design, so this means new vaults. We'll publish the design, and a simple in-app way to move your balance privately, before anything goes live. **No rush and no public withdrawal needed.**

### Part 3. A quantum-safe way to sign in · *planned*
Today your private account is made from your wallet's signature. A future quantum computer could work out a wallet's key from its public key and rebuild the account. We'll add a **passkey** sign-in (Face ID or a fingerprint) whose account keys come from a secret no quantum computer can rebuild, with recovery words as backup. Sign-in with Google or email will come too, for an easier start. Wallet sign-in stays as it is.

### What we won't say
We won't call Cloak "quantum-proof". Wallets on every EVM chain still rely on today's signatures. We'll be exact about what each part covers.

**Cloak will never ask for your keys, your notes, or a "migration" signature in a DM.** Any move happens in the app at oncloak.xyz, announced here first.

---

## Internal notes (not for publishing)

| Part | Research | Status, Dec 7 |
|---|---|---|
| Today | Notes 08, 09 | Caps held; no new BN254 vaults (V2 vaults and Router V5 not on mainnet). **Deposits stay open (Bob, Dec 7)**, unlike Gloam's front end. Amounts are small and capped (note 08). Set the large-withdrawal alert (note 08, item 4) |
| 1. Sealing | Notes 14, 16 | SDK 0.12 on `continuous-innovation` (testnet) and `postquantum`, commit `79ee55e`; poison-memo skip and no-downgrade tests pass (CI session). Mainnet needs cache-free deploys (newer `@noble/hashes`). Wording: "post-quantum sealing", not "quantum-safe": wallet-made keys until part 3 |
| 2. Proofs | Notes 10, 11, 14 | Gloam: hash-based, checked on chain, no wrapper; Poseidon/tree/`IGloamVault` likely unchanged; proofs tens of KB; no timeline. Cloak: redeploy the private-side contracts against new vault addresses; build the move flow |
| 3. Sign-in | Note 15 | Spec only. Open problem: seeds and recovery words |

**Not in the public roadmap (parked):**
- **Post-quantum TLS** on the site and relay (note 05, item 7): a hosting setting that protects the link between a user's IP address and their private activity. Unchecked; can ship quietly whenever.
- **Owner keys** of Cloak's contracts (note 05, item 6). **Not the same as part 3:** part 3 protects *users'* private accounts; this is the *team's* admin wallet or Safe that owns Cloak's contracts. **Low risk, because owner keys can't move users' funds, and raising anything waits 3 days in public** (checked Dec 7 in Gloam `main` and Cloak `continuous-innovation`):
  - **Gloam's vaults** (`VaultOwnerGuard`): the owner can only queue deposit-limit and withdraw-fee changes through a **3-day timelock** (`CHANGE_DELAY = 3 days`, fee capped at 1%), lower limits or the fee instantly, and sweep native coin that backs no note. It can never swap the proof checker, move ownership, or touch notes.
  - **Cloak's contracts:** settings changes (fee recipients, factories, raising caps) go through `CloakDelayed` (`SETTING_DELAY = 3 days`). The launch and ecosystem vaults use the same 3-day timelock; lowering caps is instant. The governor's parameters also wait 3 days. No owner function that sends users' tokens was found (only `CloakTradeFee.transferOwnership`, which hands over ownership, not funds).
  - **So a cracked owner key could:** queue a cap raise, a fee raise (up to 1%) or a new fee recipient, all public for 3 days and cancellable; lower caps (blocks deposits, takes nothing); sweep stray native coin. **It couldn't take anyone's private balance.**
  - **Fixes, when the time comes:** a post-quantum account or hash-based owner signatures once Elysium supports them, and alerts on every queued change so 3 days is enough to react. Years away; documented, not on the roadmap.
- **Cloaked Perps** (notes 12, 13): a side project, not part of Cloak's roadmap (Bob, Dec 7).

**Before publishing:**
- "deposit limits… keeping them where they are" commits the team; make sure it's agreed.
