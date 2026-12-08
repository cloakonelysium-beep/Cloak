# Research 15: the login spec (three doors, one of them post-quantum)

> **Superseded by [note 20](20-PQ-LOGIN-SPEC-V2.md)** (Dec 8): no recovery words, no stored backups, wallet stays the normal login, Google / Apple provider on hold. Kept for the reasoning.

Status: **spec, nothing built. For later discussion; not for now.** Written Dec 7, 2026, from Bob's decisions in conversation. **What gets built now** is only the Gloam SDK 0.12 upgrade on today's wallet login: see [note 16](16-BUILD-BRIEF-SDK-0.12.md). Supersedes the options table in note 05. Related: note 10 (part 3 of the fix), note 14 (Duke's reply and Gloam's code).

## 1. Decisions so far
1. **Keep today's login now:** connect a wallet, and every private secret is derived from its signature. Upgrade it to Gloam SDK 0.12 (note 16).
2. **Later, one sign-in screen with three doors:**
   - **Connect wallet**: derived from the wallet. Not post-quantum. Only you.
   - **Google / email**: for an easier start. Privy makes a wallet for the user, and the private account is derived from that wallet's signature, like "connect wallet" with Google on top. Not post-quantum. You and Privy.
   - **Passkey**: **the post-quantum door.** Bob wants at least one post-quantum way in, and this is it.
3. **Never say "Cloak is quantum-proof".** Passkey accounts are a "quantum-safe private account"; the vault proofs are still BN254 until the move (notes 08–10).

## 2. The three doors

| | Connect wallet | Google / email | Passkey |
|---|---|---|---|
| **Where secrets come from** | HKDF of the wallet's signature on a fixed message (`gloamKeysFromSignature`, today) | The same, but the wallet is Privy's embedded wallet | The passkey's PRF secret is the account seed (section 3) |
| **Backup needed** | No: the wallet rebuilds it | No: Privy's wallet rebuilds it | Recovery words (mandatory). Later, a server copy for extra passkeys (section 4) |
| **Post-quantum** | No (a wallet that has sent a transaction exposes its key) | No (and Google's and Privy's own keys are classical) | **Yes** for the account: no public key exists that could rebuild it |
| **Who can open the account (shown under the button)** | "Only you" | "You and Privy. Your Google or email account protects it" | "Only you. Quantum-safe" |
| **Main real-world risk** | A stolen wallet key | Privy, or a takeover of the Google or email account | A lost passkey without the recovery words |
| **Public wallet** | The connected wallet | Privy's wallet (hiding it is optional: it barely changes the risk, since Privy can sign with it anyway) | None needed: private-first, the relay pays fees. A public wallet can be linked |

**Login is not what makes an account post-quantum.** Google sign-in, email codes and Privy all rest on classical cryptography. What matters is where the secrets come from. Only the passkey's PRF secret is made by a hash with no public key behind it.

## 3. The passkey door, version 1: the passkey is the seed
1. **Sign-up:** create a passkey with the WebAuthn **PRF** extension. Ask it for its PRF output with a fixed Cloak salt (e.g. `"cloak-account-seed-v1"`). That 32-byte output is the **account seed**.
2. **Keys:**
   - `gloamKeysFromBytes(seed)` gives the note seed and the P-256 receive key, with no new derivation code;
   - HKDF of the seed with its own label gives the 64-byte ML-KEM seed for `gloamr2`, exactly as in note 16.
3. **Every day:** Face ID → the same PRF output → the same account. Like "connect wallet", but nothing a quantum computer can attack.
4. **New phone:** the passkey syncs through iCloud Keychain or Google Password Manager (end-to-end encrypted; they can't read it), and Face ID rebuilds the account.
5. **Recovery words (mandatory):** right after sign-up, show the seed once as words (BIP-39 style, 24 words) and require the user to confirm they wrote them down. Entering the words later rebuilds the same account without the passkey.
6. **No server and no stored secrets.**

**Why it's quantum-safe:** the PRF secret is an HMAC computed inside the authenticator. There's no public key to recover it from. The passkey's ordinary login signature uses P-256, but that's separate and never used to make keys.

## 4. The passkey door, version 2: more than one passkey
In version 1, a second passkey (say, a laptop with its own) gives a different PRF output, so a different account. Version 2 fixes that **without moving anyone's money**:
- keep the **version 1 seed** as the account's seed;
- store it encrypted ("wrapped") under each additional passkey's PRF secret, Gloam's backup layout: HKDF of the PRF output gives a backup id, a write token and an AES-GCM key, and **the server sees only the id, the token's hash and ciphertext** (Gloam `app/src/lib/recovery.ts`);
- a new passkey is added from a device that already has the seed.

## 5. Rules
1. Recovery words are mandatory for passkey accounts; the account isn't funded until they're confirmed.
2. One seed per account, so every device gives the same addresses. This avoids the "two devices, two `gloamr2` addresses" effect Duke described.
3. Cloak never sees a secret. Any server only ever holds ciphertext, ids and token hashes.
4. The custody line under every button, exactly as in the table.
5. No more providers: Privy covers Google and email; the wallet connector covers wallets.
6. **Upgrade button for wallet and Google/email users:** "Make my private account quantum-safe" creates a passkey account and moves the balance privately inside the vault (the move flow, note 10). Time it with the move off BN254, so users move once.

## 6. The open problem: seeds
Bob flagged it: a passkey account brings **a seed people must not lose.**
- Recovery words are what crypto users know, but many will skip or lose them. Ways to soften it: show them again from Settings (after Face ID); a reminder until confirmed; an optional encrypted copy under a second passkey (version 2).
- **A lost passkey and lost words means a lost account.** There's no "forgot password". Say so before sign-up.
- Exporting the words is a phishing target. Show them only after Face ID, never on request from a link.
- To decide later: whether the words are the seed itself or an encryption of it; whether to offer a printable backup sheet.

## 7. Before building (later)
1. **PRF support:** which phones, browsers and security keys support it today, and what non-PRF devices get (recovery words only, or "use wallet or Google instead"). Gloam's `PasskeySupportLevel` (yes / maybe / no) is a model.
2. **Privy:** where its embedded-wallet signatures are made and kept (for the honest custody line), and its two-step verification for Google and email users.
3. **The roadmap's "Sign in with Google" item** (`docs/ROADMAP.md:82`) already matches the Google / email door. Add the custody line and two-step verification to it.
4. **Gloam's license**, before reusing `recovery.ts` for version 2.
5. `docs/specs/BROWSER-RECOVERY.md`: fold these rules into it.
