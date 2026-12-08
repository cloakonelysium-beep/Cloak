# Research 20: the post-quantum login spec, every path

Status: **spec, nothing built.** Written Dec 8, 2026, from Bob's decisions in conversation. **Supersedes [note 15](15-PQ-LOGIN-SPEC.md)** (kept for the reasoning). Builds on note 05 (the first account spec), note 10 (part 3 of the three-part fix), note 14 (Gloam's code), note 16 (SDK 0.12, live on testnet) and note 18 (the vault move). Code facts are from `main` at `38f7bc9`.

**The Google / Apple path (section 6) is on hold:** the provider may be Turnkey rather than Privy. Section 6 is written provider-neutral, with the questions each provider must answer. **Read 6.5 first:** with Turnkey, an account made from the wallet's signature could be opened by Cloak's own Turnkey account.

## 1. Decisions (Bob, Dec 7–8)

1. **Connect wallet stays the normal login, for new and existing users.** Nothing about it changes beyond SDK 0.12 (note 16).
2. **Passkey is added to the login page as the only post-quantum way in.** The passkey's PRF secret makes the private account directly: passkey → private balance, no wallet in between.
3. **Requirements for the passkey path:** post-quantum; recoverable on a new phone; custody with the user only; **no recovery phrase; no stored recovery keys or backups.**
4. **Google / Apple sign-in stays, for newcomers.** Two ways are on the table (section 6): **C1**, our way, where a provider's hidden embedded wallet makes the account (its custody risk accepted, "semi" quantum-safe, never labelled "quantum-safe"); and **C2**, Gloam's way, where Google / Apple only sign the user in and the private account comes from a passkey. Provider (Privy or Turnkey) and way to decide; with Turnkey only C2 works (6.5).
5. **Anywhere the app needs a public wallet**, a passkey (or Google / Apple) user sees "Connect your preferred wallet". The public wallet is never used to make the private account.
6. **Never say "Cloak is quantum-proof."** Only the passkey account is a "quantum-safe private account", and the vault proofs stay BN254 until the move (notes 08–10).

## 2. What makes a login post-quantum

**The login is not what matters. Where the account's secret comes from is.** Google, Apple, email codes and the providers all run on classical cryptography. The question is whether a quantum computer can rebuild the secret that makes the private account.

A quantum computer turns an elliptic-curve **public key** into its private key. It can't reverse a hash or break AES-256. So the account secret is safe if no public key behind it is ever exposed. A public key gets out in three ways:

| How a public key leaks | Example |
|---|---|
| A transaction from that key | Any wallet that has ever sent a transaction |
| A signature anyone else sees (ECDSA signatures reveal their public key) | "Sign in with Ethereum", a dapp login, a signature sent to a server |
| Whoever holds or makes the key | A wallet provider |

| Path | Secret comes from | Public key behind it | Post-quantum? |
|---|---|---|---|
| Connect wallet | The wallet's signature on a fixed message | On chain once the wallet sends a transaction | **No** |
| Passkey | The passkey's PRF output: an HMAC inside the authenticator | **None exists** | **Yes** |
| Google / Apple | A hidden provider wallet's signature on a fixed message | Never on chain, never shown; the provider holds it | **Against attackers who only see the chain.** Not against the provider |

## 3. The login screen

One screen, three sections, in this order:

| Section | Button | Line under it (custody, exactly) |
|---|---|---|
| **Wallet** (default) | Connect wallet | "Only you. Your wallet makes this account." |
| **Quantum-safe** | Sign in with passkey / Create a passkey account | "Only you. Quantum-safe. Your passkey is saved encrypted in your Google or Apple account." |
| **Easy start** (on hold) | Continue with Google / Continue with Apple | C1: "You and [provider] hold this account. Hidden from quantum attacks on the chain." C2: "Only you. Quantum-safe. Google / Apple sign you in; your passkey protects your private balance." (section 6) |

A "What's the difference?" link opens the table in section 2 in plain words. Gloam's one-button sheet (`e0ca69a6`, note 14) is a model for the layout.

## 4. Path A: Connect wallet (unchanged)

- `wallet.signTypedData(ACCOUNT_TYPED_DATA(chainId))` → `gloamKeysFromSignature(sig)` (`packages/sdk/src/core/gloam.ts:133,180`; `gloamPrivate.ts:213`). With SDK 0.12, the ML-KEM seed is HKDF of the same signature (note 16).
- New device: connect the same wallet, sign, same account. Nothing to back up.
- **Check note 22 before building:** one wallet can produce more than one valid form of the account signature, and some wallets sign differently every time. Today's derivation uses the raw bytes, so a different form opens an empty account.
- Label: "post-quantum sealing" for its `gloamr2` address, never "quantum-safe". The seed is only as strong as the wallet.
- Wallet users get the upgrade in section 8.

## 5. Path B: Passkey (the post-quantum path)

### 5.1 Create
1. `navigator.credentials.create` with:
   - `rp.id = "oncloak.xyz"`, so the same passkey works on `oncloak.xyz`, `testnet.oncloak.xyz` and `elysium.oncloak.xyz`;
   - `user.id` = 16 random bytes (identifies nothing), `user.name = "Cloak private account"`, `user.displayName` = "Cloak · created 8 Dec 2026" so users can tell passkeys apart in their password manager;
   - `authenticatorSelection: { residentKey: "required", userVerification: "required" }`, `attestation: "none"`;
   - `pubKeyCredParams`: ES256 and RS256 (the passkey's signature is never used; section 5.9);
   - `extensions: { prf: { eval: { first: salt(chainId) } } }`.
2. Check `getClientExtensionResults().prf.enabled`. If it's false, delete nothing, tell the user this device can't make a quantum-safe account, and offer the QR route (5.6) or the other doors.
3. Some authenticators return the PRF result at creation and some only on use. If there's no result, call `navigator.credentials.get` for the new credential straight away.
4. Before the account is used: the user picks where it's saved. The sign-up screen says: **"Save it to Google Password Manager to recover on any phone, Android or iPhone. Saved to iCloud Keychain, it recovers on Apple devices."** The website can't choose the password manager; the browser or the user does.
5. Before sign-up, one honest screen: "There's no password reset. If you lose your Google (or Apple) account and every device with this passkey, the account and its balance are gone."

### 5.2 Keys
- `salt(chainId) = SHA-256("cloak-account-seed-v1|" + chainId)`. One salt per chain, as today's account message carries `chainId`: one passkey gives a testnet account and a mainnet account, separate, as with a wallet today. (The browser adds its own "WebAuthn PRF" prefix before the authenticator sees it.)
- `prf` = the 32-byte PRF output.
- `ikm = HKDF-SHA256(prf, salt = empty, info = "cloak-passkey-account-v1", 64)`, a version hook so the passkey source can never collide with a signature or a claim-link seed.
- `gloamKeysFromBytes(ikm)` → note seed and P-256 receive key. **No new derivation code.**
- ML-KEM seed = `HKDF-SHA256(ikm, info = "cloak-mlkem-seed-v1", 64)`, the same label as note 16.
- Everything else (one-time exit keys `exitKeyFor`, receive-box keys `receiveKey(n)`, bid owner keys) already derives from the note seed, so it follows unchanged.

### 5.3 Sign in, every day
- `navigator.credentials.get` with **no** `allowCredentials` (discoverable), `userVerification: "required"`, the same PRF salt → the same keys.
- Face ID, a fingerprint, the device PIN or the password manager's PIN are only **unlocks**. They all release the same passkey, so the same PRF output, so the same account.
- Keep the keys only as long as today's wallet session does. Reuse the device box (`apps/web/src/deviceBox.ts`); the PRF output and `ikm` are never written to storage.

### 5.4 New phone, same ecosystem (the normal recovery)
- **Google Password Manager:** sign into the same Google account on any Android, any Chrome (Windows, Mac, Linux), or an iPhone on iOS 17+ with Chrome set as the AutoFill provider. Google asks for the old device's screen lock or the Google Password Manager PIN, the passkey appears, and Face ID gives the same account.
- **iCloud Keychain:** any Apple device on the same Apple account.
- Nothing is typed in, and nothing is stored by Cloak. The sync is end-to-end encrypted: Google and Apple can't use the passkey.

### 5.5 How the app knows it's the same account
- There's nothing to compare against, by design (no stored record). The same passkey always gives the same keys; a different passkey gives a different, empty account. Nothing is lost by picking the wrong one.
- **Empty-account warning:** after sign-in, if the scan finds no notes, no memos and nothing waiting at receive address #1, show: "This passkey opens a new, empty account. Have you used Cloak with another passkey? Sign in with that one instead." with "This is right" and "Try another passkey".
- The device may remember which credential id it used last (a convenience, not a secret).

### 5.6 Switching ecosystems (iPhone with iCloud Keychain → Android, or the reverse)
No stored copy, so the passkey can't be copied across. Two ways, both with nothing stored:
1. **Keep using it by QR:** on the new phone, "Sign in with passkey" → "use a phone or tablet" → scan with the old phone. The old phone's passkey gives the PRF output over the cross-device link. (Safari had a PRF gap here before iOS 18.4; test it, section 11.)
2. **Move to a new passkey:** sign in by QR as above, create a new passkey on the new phone, and **privately move the balance** to its account (the move flow, note 18: in pieces, through the relay). The old account is then empty.

### 5.7 One account, one passkey
- Two passkeys can't open the same account without a stored, locked copy of the seed (a second passkey's PRF output is unrelated to the first). That's ruled out (decision 3). So **each passkey is its own account.**
- Recovery therefore rests on the sync account (Google or Apple). **Losing that account and every device with the passkey loses the private account.** That's the one risk this design accepts. Google's and Apple's own account recovery is the backstop.
- Later and optional, only if users ask: an "advanced" backup (a locked copy under a second passkey, Gloam's `recovery.ts` layout, or recovery words). Off by default. Not in this spec's build.

### 5.8 Devices without PRF
- Use another device's passkey by QR (5.6, way 1).
- Or use Connect wallet or Google / Apple, with their own labels.
- Show support as yes / maybe / no before sign-up, as Gloam's `PasskeySupportLevel` does, and treat it as a hint only: tests show browsers' "supported" answers sometimes disagree with what happens. The real test is step 3 of 5.1.

### 5.9 Rules for the passkey path
1. **Only the PRF output is used.** The passkey's own P-256 signature never goes on chain and never makes keys. (Many "passkey wallets" use that signature as an on-chain signer; that's a public curve key, not post-quantum.)
2. No server stores anything for this path: no PRF output, no seed, no locked copy, no credential list.
3. The PRF output is requested only on a Cloak page, after the user taps a Cloak button, never from a link's parameters.
4. **Receive on `gloamr2` only.** The account's classical `gloamr1` form (`classicReceiveTag`) is never shown, and @names aren't offered to passkey accounts until names resolve to `gloamr2` (today they resolve to `gloamr1`, note 16).
   - To check before building: whether a `gloamr1` ticket carries a spendable note secret. If it does, a quantum attacker who opens an unswept classical ticket could take that payment, not just read it.
5. The receive-address list problem in `docs/BROWSER-RECOVERY-FOR-DEPOSITS.md` applies here exactly as for wallet users: a new device finds receive address #1 but not later ones. Fix it once for both.

### 5.10 Funding and spending without a wallet
A passkey account needs no public wallet for the private side:
- **Money in:** a receive address (send from an exchange or another chain through Relay; the relay moves it into the private balance), a card payment, a private payment to its `gloamr2` address, or a claim link. **No public wallet is needed to shield.** Caveat: on a new device only receive address #1 is found again until `docs/BROWSER-RECOVERY-FOR-DEPOSITS.md` is fixed (5.9, rule 5).
- **Money out and private actions:** private sends, swaps, rounds and private bids all go through the relay, which takes its fee from the amount moved. Private bids already use one-time wallets made from the private account (`gloamBids.ts`, `Docs.tsx:117`).
- **Public actions** need a public wallet (section 7).

### 5.11 What a quantum attacker could still reach in a passkey account
These keys are made from the note seed by a one-way hash (`gloam.ts:736`, `gloamPrivate.ts:1086`), then sign on chain, so their public keys are exposed. Breaking one gives **that key only, never the seed or the account**:
- a receive box's owner key: what's waiting in that box, not yet collected;
- a one-time exit or bid key: that escrow or seat, while it's open.

Collecting promptly keeps this small. It's the same for wallet accounts.

## 6. Path C: Google / Apple (on hold; provider and way to decide)

Two ways, C1 (ours: 6.1–6.4) and C2 (Gloam's: 6.6). Section 6.7 compares them.

### 6.1 C1, our way: the hidden wallet makes the account (either provider)
1. Sign in with Google or Apple at the provider.
2. The provider makes an embedded wallet for the user. **This wallet is hidden**: it exists only to sign `ACCOUNT_TYPED_DATA(chainId)` once per session.
3. `gloamKeysFromSignature(sig)` makes the private account, as for Connect wallet. The signature stays in the browser.
4. New phone: sign in with the same Google or Apple account, the provider restores the same wallet, the same signature, the same account. No passkey, no phrase, and Cloak stores nothing.

### 6.2 Keeping the wallet hidden (requirements for any provider)
Hiding it in Cloak's UI is not enough: Privy, for one, lets users export keys and send transactions **through its own API with their login token, even if the app never offers it**. So the lock has to be in the provider's settings too.

| # | Requirement | Why |
|---|---|---|
| 1 | **Export denied** by a provider-side rule | Otherwise the key can be exported outside Cloak, imported into a normal wallet, and used |
| 2 | **Every way of sending denied** (send transaction, sign transaction, user operations) | A transaction puts the public key on chain for good, even if made with a stolen login token |
| 3 | **Signing allowed only for Cloak's account message** (exact domain and message) | Any other signature reveals the public key to whoever gets it |
| 4 | The provider's wallet screens off (Privy: `showWalletUIs: false`) | They show the address and signing prompts |
| 5 | Off: smart wallets, session or delegated signers, extra chains' wallets (Solana), wallets shared across apps | Each makes the wallet sign or exist outside Cloak |
| 6 | Cloak never shows or logs the address, never sends the signature to the relay or any server, never uses this wallet for "Sign in with Ethereum" or a dapp connection | The address is only a hash and is safe in memory, but showing it invites funding; signatures reveal the key |
| 7 | Two-step verification on the provider account | The Google or Apple login becomes the root of trust: taking it over takes over the account |

If requirement 3 can't be met, the path still works, but a stolen login token could get one stray signature (revealing the public key to that attacker). Requirements 1 and 2 still stop it from going on chain or being exported.

### 6.3 What remains (the accepted risk)
- An attacker who only sees the chain, quantum or not, gets nothing.
- **The provider can rebuild the key** in its secure hardware (Privy: two shares, rebuilt in a Nitro enclave on every signature). A breach there gives the key directly, with no quantum computer needed. Accepted (decision 4).
- A Google or Apple account takeover takes over the private account.

### 6.4 Questions for each provider before choosing
| Question | Privy | Turnkey |
|---|---|---|
| Can export be denied for every route, including their API and any self-service recovery site? | Docs: export is on by default unless a DENY policy is set; to confirm per route | To confirm (Turnkey has a policy engine and an export activity) |
| Can sending and transaction signing be denied entirely? | To confirm | To confirm |
| Can signing be limited to one exact typed message? | To confirm | To confirm (policies on sign activities and payloads) |
| Where is each signature made, and does it pass through their servers? | In their enclave; the signature returns to the browser | To confirm |
| Recovery on a new device with only Google / Apple? | Automatic recovery: yes, the login token is the root of trust | To confirm (Turnkey sign-in is passkey, email or OAuth) |
| Wallet scoped to Cloak only (not shared with other apps on the same login)? | Default per app; to confirm | To confirm |
| Apple sign-in supported? | Yes | To confirm |
| **Does it keep a record of signatures that the app's own account can read?** | To confirm | **Yes** (section 6.5) |

Note: Privy is already a dependency of `apps/web` (`spicenet-flow.tsx`, `@privy-io/react-auth`). Gloam uses Turnkey for its embedded wallets and backs them up under a passkey, because Turnkey could otherwise rebuild a key made from those wallets' signatures (note 14).

### 6.5 Finding (Dec 8): Turnkey keeps every signature, so a signature-made account isn't "you and Turnkey"
Read in Gloam's public code at `871f795` (Dec 8):
- **Every Gloam sign-in is a Turnkey wallet.** The sheet offers email, Google, Apple and passkey (`app/src/lib/embeddedWallet.ts:255`, `signInSheet.ts`). Each opens the same Turnkey wallet, whose key Turnkey makes and keeps (`embeddedWallet.ts:1–5`). Gloam's passkey sign-in only proves who you are to Turnkey ("No Gloam account uses that passkey"); it makes no secret. The wallet is the account's id in the browser (`accountScope.ts:14–16`) and sends public transactions through Turnkey's gas station (`turnkeyBridge.ts`), so its public key does go on chain.
- **Gloam's private balance is not made from that wallet.** Its secrets are random and live in the browser (`embeddedRecovery.ts:5`). A new device gets them from an encrypted backup on Gloam's server, locked by a **separate passkey's PRF secret** (salt `gloam/recovery/prf/v1`, `recovery.ts:343`), or by a wallet signature only where a passkey can't be made, with a warning.
- **Gas, for the record:** Gloam runs its own relay (`app/src/lib/relay/`), which sends private actions and takes its fee from the amount moved, as Cloak's does. Turnkey's gas station pays only for the **Turnkey wallet's own public transactions** (shielding from it, for one) on chains where sponsorship is on, and only when the wallet lacks gas (`embeddedProvider.ts:136`, `pickGasRoute`). Browser-wallet users pay their own gas for public transactions, as on Cloak.
- **Why they refuse signature-made keys for Turnkey wallets**, in their words: "Turnkey makes this wallet's signatures and keeps a record of them, so Turnkey, and anyone with access to Gloam's Turnkey account, could open a backup made with one" (`embeddedRecovery.ts:126`, and lines 10–12: activity results Gloam's Turnkey account can also read).

**What it means for path C:** section 6.1 makes the private account from the hidden wallet's signature. With Turnkey, that signature sits in Turnkey's activity records, readable by Turnkey **and by anyone with access to Cloak's Turnkey account**. The custody line would be "You, Turnkey **and Cloak**", which makes Cloak able to open its users' private balances. Hiding the wallet doesn't help: the signature is recorded whatever the UI shows. Requirements 1–7 in 6.2 don't touch it.

Options if Turnkey is chosen:
1. **Gloam's model:** Turnkey for sign-in and a public wallet only; the private account comes from a passkey's PRF output (path B). Google / Apple users then also make a passkey for the private side. Honest and post-quantum; one more step.
2. **Say "You, Turnkey and Cloak" under the button.** Not advised.
3. **Ask Turnkey** whether a secret can be made in the browser from the wallet without leaving a readable record (for example, signing that isn't stored as an activity result, or an export encrypted to a key only the browser holds). Not known to exist; if it does, check it doesn't break requirement 1 (export denied).

Before choosing Privy, ask the same question: does Privy keep signatures anywhere Cloak's Privy account, or Privy staff, can read?

### 6.6 C2, Gloam's way: Google / Apple sign you in; a passkey makes the private account
The provider does the front door and (optionally) a public wallet. The private side is path B.
1. **Sign in** with Google, Apple (or email) at the provider. The provider makes a wallet for the user, as Gloam's does.
2. **The private account comes from a passkey**, never from that wallet: the first time, the app asks the user to make a passkey ("Protect your private balance with Face ID"), and its PRF output makes the account exactly as in section 5.
3. **New phone:** sign in with Google / Apple, then Face ID on the synced passkey: the same account.
4. **The provider's wallet is a normal public wallet.** No hiding rules (6.2 doesn't apply): it can be shown, funded and used for public actions (section 7), so a newcomer has a public wallet with no MetaMask. Its public key going on chain doesn't matter: nothing private is made from it. Optional: Cloak can also skip it and keep "Connect your preferred wallet".
5. **Never** offer to make the private account from the provider wallet's signature, even where a passkey can't be made. Such a user gets the QR route (5.6) or is told this device can't hold a private account. (Gloam offers a signature-locked backup there, with a warning; with Turnkey that's openable by Cloak's Turnkey account, so Cloak doesn't.)

Two sub-options for where the passkey's secret goes, the same choice as path B itself:
- **C2a, nothing stored (path B as specified):** the passkey's PRF output *is* the seed. One passkey per account; switching between Apple and Google means a private move (5.6).
- **C2b, Gloam's exact layout:** a random seed made on the device, stored on Cloak's server **encrypted under the passkey's PRF output** (an id, a token hash and ciphertext; Gloam's `recovery.ts` and `passkeyWrap.ts`, MIT-licensed, reusable with their notice). Several passkeys can lock the same seed, so iPhone ↔ Android needs no move. Costs: a stored (encrypted) copy, which decision 3 rules out for path B, and a backup service to run. Cloak backs up one seed once; Gloam backs up every note as it arrives, because its note secrets are each random.

Custody line for C2: "Only you. Quantum-safe. Google / Apple sign you in; your passkey protects your private balance." The provider can't open the private account: it never sees the passkey's secret.

### 6.7 C1 or C2

| | C1: hidden wallet makes the account | C2: Gloam's way |
|---|---|---|
| New phone | **Google / Apple alone** | Google / Apple, **plus Face ID on the passkey** |
| Who can open the private account | You and the provider; **with Turnkey also Cloak's Turnkey account** (6.5) | **Only you** |
| Post-quantum | Against attackers who only see the chain | **Yes** |
| With Turnkey | **No** (6.5) | Yes |
| With Privy | Only if Privy keeps no readable record of signatures (to confirm) | Yes |
| Provider wallet | Hidden for ever, 7 rules (6.2) | A normal public wallet, or none |
| Extra build | The 6.2 locks, per provider | Reuses path B; the sign-in sheet only |
| Label | "You and [provider]. Hidden from quantum attacks on the chain." | "Only you. Quantum-safe." |

**Rule of thumb:** Turnkey → C2. Privy → C1 is possible if Privy answers the record question cleanly; C2 still works and is the stronger promise.

## 7. Where the app needs a public wallet

A passkey or Google / Apple user has no public wallet. These actions send transactions from one (found by searching `apps/web/src` for `writeContract`, `sendTransaction` and `eth_sendTransaction`; the build must search again):

| Action | Code |
|---|---|
| Public swaps on a token's pair | `components.tsx:531–535` |
| Sealed-bid refunds | `bell.tsx:82` |
| Admitting a launch to the launch vault | `pages/Launch.tsx:119` |
| Burning | `pages/token/Token.tsx:437` |
| Paying a request publicly | `pages/Pay.tsx:120–125` |
| Bridging from another chain | `bridge.tsx:217` |
| Creating a launch, public bids, drops, vesting and other public contract calls | Search `CreateForm.tsx`, `DropCreate.tsx`, `EscrowCreate.tsx` and the SDK's wallet calls |

**Rule:** each shows "Connect your preferred wallet" in place of the action, and offers the private version where one exists (private bid, private swap, private payment).

**The public wallet never makes the private account.** A passkey user who connects MetaMask for a public swap keeps the passkey account; nothing is derived from MetaMask's signature. The app should not ask the connected wallet to sign `ACCOUNT_TYPED_DATA` while a passkey account is open.

**Privacy:** connecting a public wallet in the same session as a private account lets anyone watching the relay and the RPC guess they're the same person. Say so in one line where the wallet is connected ("Using a public wallet here is visible on chain"), as for wallet users today.

## 8. Upgrade: wallet (or Google / Apple) user → passkey account

- A button in Settings and on the vault-move screen: **"Make my private account quantum-safe."**
- Flow: create a passkey account (5.1), then the private move from the old account into it (note 18, step 4: notes leave in standard pieces, through the relay, spread over time).
- **Timing:** with the move off BN254 (note 18), so users move once. Offered earlier only as an opt-in for users who accept moving twice.
- After the move, the old account keeps working for anything that arrives late (receive boxes, links); the app offers to sweep it again.

## 9. Words to use

| Say | Don't say |
|---|---|
| Passkey: "quantum-safe private account" | "Cloak is quantum-proof", "quantum-safe" for anything else |
| Wallet: "post-quantum sealing" for its `gloamr2` address | "quantum-safe" for wallet accounts |
| Google / Apple: C1 "hidden from quantum attacks on the chain"; C2 "quantum-safe" (it's a passkey account) | "quantum-safe" for C1 accounts |
| "Only you" (wallet, passkey) / "You and [provider]" (Google / Apple) | "Non-custodial" with no detail |

## 10. What this doesn't cover
- **Public wallets and owner keys** stay secp256k1 until Elysium has post-quantum accounts (note 05, item 6; note 17).
- **Vault proofs** stay BN254 until the move (part 2, notes 10 and 18).
- **Apple's and Google's passkey sync** is end-to-end encrypted, most likely with classical key exchange. An attacker would need their stored copy, far harder than reading a public key off the chain. Check whether either has moved its sync to post-quantum.
- **Connections to Cloak's servers** (hybrid post-quantum TLS, note 05, item 7).

## 11. Before building: a PRF test page
A one-page test on `testnet.oncloak.xyz` (the real `rp.id`): create a passkey with PRF, show a short fingerprint of the output (never the output), then sign in again on a second device and compare fingerprints.

| Device and manager | Create gives PRF | Sign-in gives the same output | Second device, same sync account | By QR from a phone |
|---|---|---|---|---|
| iPhone, Safari, iCloud Keychain (iOS 18.4+) | | | | |
| iPhone, Chrome as AutoFill provider, Google Password Manager | | | | |
| Android, Chrome, Google Password Manager | | | | |
| Mac, Safari and Chrome | | | | |
| Windows, Chrome, Google Password Manager | | | | |
| Windows Hello (device-bound) | | | n/a | |
| Firefox (desktop) | | | | |
| 1Password, Bitwarden | | | | |
| A security key (YubiKey) | | | n/a | |

Reported today (vendor blogs and community tests, not Apple, Google or Microsoft): Google Password Manager supports PRF everywhere; iCloud Keychain from iOS 18.4 and macOS 15.4; Windows Hello since Feb 2026 (device-bound); Firefox 148+.

## 12. Build order
1. The PRF test page and the table in section 11.
2. **SDK:** `passkeyAccountKeys(prf, chainId)` next to `gloamKeysFromBytes`; unit tests: deterministic, distinct from wallet-made keys and claim links, distinct per chain.
3. **App:** the login screen (section 3), passkey create and sign-in, the empty-account warning, `gloamr2`-only receiving, "Connect your preferred wallet" in every place in section 7.
4. Rerun `e2e-gloam` on testnet with a passkey account (scripted with a virtual authenticator that supports PRF).
5. **Later:** Google / Apple once the provider is chosen (section 6); the upgrade (section 8) with the vault move.

## 13. Open questions
1. **Google / Apple:** C1 or C2, and Privy or Turnkey (sections 6.4–6.7). Ask Privy: "Does Privy store the results of a user's embedded-wallet signatures anywhere the app's Privy account (dashboard, API) or Privy staff can read? If so, for how long?"
2. Whether `gloamr1` tickets carry spendable note secrets (5.9, rule 4).
3. Whether to show the passkey path to every user or only where the support check says yes.
4. Whether passkey users get @names once names support `gloamr2`.
5. `docs/BROWSER-RECOVERY-FOR-DEPOSITS.md`: fix the receive-address list for both paths (5.9, rule 5).

## Sources
- Chrome: [Passkeys on Google Password Manager are now available on iOS](https://developer.chrome.com/blog/passkeys-gpm-ios); [syncing between desktop and Android](https://developer.chrome.com/blog/passkeys-gpm-desktop)
- Google: [Sync passkeys securely across your devices](https://blog.google/innovation-and-ai/technology/safety-security/google-password-manager-passkeys-update-september-2024/); [passkey support on Android and Chrome](https://developers.google.com/identity/passkeys/supported-environments)
- PRF support: [Corbado: passkeys and PRF](https://www.corbado.com/blog/passkeys-prf-webauthn); [a community support matrix](https://raw.githubusercontent.com/DeOrganized/stacks-passkey-wallet/HEAD/docs/prf-support-matrix.md); [Apple forums: PRF in Safari's cross-device flow](https://developer.apple.com/forums/thread/774112)
- Privy: [security architecture](https://docs.privy.io/guide/security/architecture); [export wallets](https://docs.privy.io/wallets/wallets/export); [manage wallet UIs](https://docs.privy.io/recipes/react/manage-wallet-UIs)
- Turnkey: [export wallets](https://docs.turnkey.com/wallets/export-wallets); [enclave secure channels](https://docs.turnkey.com/security/enclave-secure-channels)
- Code: `packages/sdk/src/core/gloam.ts` (`gloamKeysFromBytes`, `exitKeyFor`), `packages/sdk/src/core/gloamPrivate.ts` (`receiveKey`), `packages/sdk/src/private/crypto.ts` (`ACCOUNT_TYPED_DATA`), `apps/web/src` (section 7)
