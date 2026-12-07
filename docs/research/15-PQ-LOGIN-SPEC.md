# Research 15: the post-quantum login spec

Status: **research spec, nothing built.** Written Dec 7, 2026, from Bob's direction: keep "connect wallet = everything derived from the wallet" for now, and add Gloam's way (random secrets, an encrypted backup) behind passkey and Google sign-in, as one sign-in screen. Builds on notes 05 (the account spec), 10 (part 3 of the fix) and 14 (Duke's reply). Gloam's code is read at `main` `0a0f27b9`.

## 1. The decision in one paragraph
One sign-in screen with **three buttons: Connect wallet, Continue with passkey, Continue with Google.** Behind them are only **two key models**:
- **Derived:** every secret is made from one wallet signature (today's model).
- **Stored:** every secret is random, kept encrypted in the browser and backed up to Cloak's server, which can't read it. This is Gloam's way, unlocked by a passkey.

Google sign-in (through Privy) is **only a door**: it recognises the person. It is never the source of any secret. **Only the stored model is genuinely post-quantum.**

## 2. How Gloam does it (verified)
- **Every secret is random, whatever the login.** Note secrets come from `randomSecretField` / `randomNoteSeed` (`packages/sdk/src/shortLink.ts:195`). Notes are kept in the browser (`LocalNote.source: "local" = browser secret`). Receive keys are random, and the ML-KEM half has a 64-byte random seed (note 14).
- **The backup** (`app/src/lib/recovery.ts`): "This browser keeps an encrypted copy of its private balance (the notes it can spend, plus its receive keys) on Gloam's server." Its key comes from **a wallet signature or a passkey's PRF output**. HKDF turns it into the backup id, a write token and the AES-GCM key. "The server only ever sees the id, the token's hash and ciphertext."
- **Embedded wallets** (`app/src/lib/embeddedRecovery.ts`): Turnkey keeps the signatures its wallets make, so "a key made from one could be rebuilt without the person". For those wallets Gloam uses a **passkey** for the backup, and offers a wallet-signature backup only with a warning.
- **The backup is optional** (it needs the person's tap). Without it, losing the browser loses the money. **Cloak must not copy that**: see section 6.
- Exception: on Starknet, Gloam makes the private account from the wallet signature.

## 3. The three doors

| | Connect wallet | Continue with passkey | Continue with Google |
|---|---|---|---|
| **Key model** | Derived | Stored | Stored |
| **How secrets are made** | HKDF of the wallet's signature on a fixed message (`gloamKeysFromSignature`, today) | Random on the device | Random on the device |
| **Where they live** | Rebuilt on demand, nothing stored | Encrypted in the browser, plus an encrypted backup on Cloak's server | Same as passkey |
| **What opens them on a new device** | The wallet | The passkey (PRF, after Face ID or a fingerprint) | Google sign-in through Privy finds the backup; **the passkey made at sign-up opens it**. Without a passkey: a key Privy holds, with a warning |
| **Who can rebuild the account (custody line in the app)** | "Anyone with this wallet's key" | "Only you" | With a passkey: "Only you". Without one: "You and Privy" |
| **Post-quantum** | **No.** A wallet that has sent a transaction exposes its key to a future quantum computer | **Yes.** Random secrets; the passkey's PRF secret comes from a hash | Yes with a passkey; without one, no better than Privy's keys |
| **Public wallet** | The connected wallet | None needed: private-first (the relay pays fees). An optional public wallet can be linked | Same as passkey. **Privy's embedded wallet is not used for the private side**, so nothing needs hiding |

**Why Privy is never the source of secrets:** an embedded wallet signs on the provider's infrastructure, so a private account made from its signature could be rebuilt by the provider, or by anyone who breaches it. That's the same reason Gloam avoids Turnkey signatures (section 2). **Confirm Privy's model** (where signatures are made and whether they're kept), but design as if it can.

## 4. The stored model, in detail

**First sign-in (passkey or Google):**
1. The device makes a random **account seed** (32 bytes).
2. All private keys come from the seed with the existing derivation:
   - `gloamKeysFromBytes(seed)` gives the note seed and the P-256 receive key, with no new derivation code (note 05);
   - plus the ML-KEM-768 seed for `gloamr2` (Gloam SDK 0.12).
3. The passkey is created with the PRF extension. Its PRF output (with a fixed Cloak salt) goes through HKDF to make: the **backup id**, a **write token** and the **AES-GCM key** (Gloam's layout).
4. The seed, plus any secrets not derivable from it (received notes, payment codes), is encrypted and uploaded. **The server stores only the id, the token's hash and the ciphertext.**
5. The seed is also kept encrypted in the browser, so daily use needs one Face ID, not a download.

**Why a seed and not Gloam's "every note random":** with one seed, most keys can be rebuilt from the seed alone. The backup then mostly needs to hold the seed (plus received notes and codes), which is smaller and simpler to merge across devices. Every secret stays random from an attacker's point of view.

**New device:**
- *Passkey:* Face ID → PRF → backup id → download → decrypt → seed → keys.
- *Google:* sign in → Privy identifies the person → Cloak finds their backup id(s) → passkey PRF decrypts.

**Daily use:** unlock the browser copy with Face ID. No wallet pop-ups, and no signature requests for the private side.

## 5. Post-quantum status per door, and the upgrade
- **Connect wallet** stays derived for now (Bob's call). With SDK 0.12, its ML-KEM seed is **also derived from the wallet signature** (a separate HKDF label). This gives it `gloamr2` addresses with no backup. Honest label: **"post-quantum sealing; full quantum safety with a passkey account"**. It's no weaker than the account itself, which is already wallet-derived (note 14).
- **Passkey and Google-with-passkey:** genuinely post-quantum on the private side. Say "quantum-safe private account" only for these.
- **Upgrade button for wallet users:** "Make my private account quantum-safe" creates a stored account and moves the balance privately inside the vault, the move flow from note 10. Done together with the move to new vaults when Gloam's hash-based vaults land, so users move once.

## 6. Rules the stored model must follow
1. **The backup is mandatory**, not optional (unlike Gloam). An account isn't usable until its first backup has uploaded.
2. **A second way back**, offered right after the first deposit: a second passkey (another device), Google linked, or a printed recovery code (the seed shown as words). Losing one phone must not lose the money.
3. **Several devices:** each device adds its received notes to the backup, and the backup merges by seed. All devices share the seed, so they share the same addresses, which avoids Gloam's "two devices, two `gloamr2` addresses" effect.
4. **Export:** the user can download their encrypted backup and the recovery code at any time, so Cloak's server going down never locks anyone out.
5. **Cloak never sees a secret:** the server holds only ciphertext, ids and token hashes. Write it down as a security property and test it.
6. **No other wallet providers.** Privy already covers Google, email and more; the wallet connector covers wallets.

## 7. The sign-in screen
```
   Sign in to Cloak
   [ Continue with Google ]     Only you can open your account (with a passkey)
   [ Continue with passkey ]    Only you can open your account
   [ Connect wallet ]           Anyone with this wallet's key can open it
```
- One screen, three buttons; each shows its custody line.
- Google users are asked for a passkey in the same step. If their device can't make one, they see the warning before continuing.
- Wallet users see "Make it quantum-safe" in Settings.

## 8. Before building
1. **Privy:** where embedded-wallet signatures are made and whether they're stored; how to get a stable user id for finding backups without making a wallet at all.
2. **PRF support:** which phones, browsers and security keys support it today (Gloam's `PasskeySupportLevel` of yes / maybe / no is a starting point), and the fallback for "no" (recovery code only, or the Privy-held key with a warning).
3. **The server:** storage, rate limits, write tokens, and deleting a backup (Gloam's design: id + token hash + ciphertext).
4. **Gloam's license**, before reusing `recovery.ts` and `embeddedRecovery.ts`.
5. **Ties:** `docs/specs/BROWSER-RECOVERY.md`, the roadmap's "Sign in with Google" item (it currently derives from the Privy wallet's signature, and this spec replaces that), and note 05's options table (this spec supersedes it).
