# Logins: passkey, Google and wallet

Status (Dec 19): **built on branch `logins`, going to testnet.** Bob, Dec 18 to 19. The two recovery options in
section 4 are **optional and not built**: added only if testnet shows passkey recovery is a real problem.

## 1. What's built

One **Sign in** picker, with no explanations on it:

1. **Continue with passkey** (a small PQ badge). One button. It signs in first; only when there's no Cloak passkey
   here (a new browser, passkeys only for other apps, or the window closed) does it turn into **Create a passkey**,
   with "Have a passkey? Try again" under it.
2. **Continue with Google**: Cloak's own Privy app (id `cmxtjjcle000e0hl9544outjm`). Privy's embedded wallet signs
   the usual account message, so the same Google account opens the same private account everywhere. Path C1 of the
   Dec 8 login spec. Privy said (Dec 18) it keeps no readable log of these signatures in our dashboard.
   Google's sign-in leaves the page and comes back to it, so the page finishes it on return and carries on to the
   account message (`apps/web/src/googleReturn.ts`, Dec 24).
   **One tap (Bob, Dec 30):** the button goes straight to Google, Cloak makes the wallet at the first sign-in, and Privy
   shows no window of its own. So a Google wallet also pays from Cloak's own button, without a second "confirm".
3. **The wallets found in this browser**, and WalletConnect where it's set up.

**No migration** of existing accounts unless the community asks (Bob, Dec 18).

## 2. The passkey account (Project Afterlight, part three)

- The passkey's PRF output is the account's secret (`passkeyAccountKeys` in the SDK: HKDF with the label
  `cloak-passkey-account-v1`, then the usual derivation). One salt per chain, so one passkey gives separate mainnet and
  testnet accounts. Relying party `oncloak.xyz`, shared by every Cloak site.
- **Nothing is stored**, on any server or in the browser. Cloak finds the account's money by scanning the chain with
  keys from that secret. The passkey itself syncs through Google Password Manager or iCloud Keychain.
- **Quantum-safe:** no public key stands behind the secret. The passkey's own signature is never used.
- Everything a passkey account sends goes through Cloak's relay (it has no wallet). Private pages work without a
  wallet: portfolio, trades, withdrawals, payment links, private bids. Public actions ask for a wallet: shielding from
  a wallet (or use the receive address), paying from a wallet, opening or settling a launch yourself, NFT drops.

### Checks in the app

| Case | What happens |
|---|---|
| The passkey isn't backed up (Chrome not signed in, Windows Hello, a security key) | "This passkey is only on this device. Lose the device and you lose this account." (the authenticator data's backed-up flag) |
| A passkey opens an empty account at sign-in | "This passkey opened a new, empty account. Have you used Cloak with another passkey?" |
| The device's passkeys can't do PRF | The passkey just made is forgotten (`signalUnknownCredential`) and the person is told to use Google or a wallet |
| The browser can't use passkeys | "This browser can't use passkeys. Use Google or a wallet." |

All tested with Chrome's virtual authenticator, Dec 18: create, sign out, sign in again (same account, same
address), other apps' passkeys, no passkey, no PRF, no passkey support, backed up and not.

### Risks we accept for now

- **Lose the passkey and the money is gone**: a device-only passkey, or losing the Google or Apple account that syncs it.
- **One passkey, one account**: no spare passkey.
- **Moving between iPhone and Android** means using the old phone by QR, or moving the balance to a new passkey account.
- **Someone else's Google account** on a shared computer: that person could open the account. No website can detect it.
- **Browsers without PRF** (iOS before 18, some Firefox) can't use the passkey door.
- **Receive addresses after #1** aren't found on a new device (`BROWSER-RECOVERY.md`; wallet users too).

## 3. How this differs from Gloam's

Gloam's sign-in (email, Google, Apple or passkey) opens a **Turnkey wallet**, whose key Turnkey holds. Gloam's private
balance lives in the browser, so Gloam keeps an **encrypted backup** of it on its server, locked by a key from the
passkey's PRF output (`app/src/lib/recovery.ts`, `passkeyWrap.ts`, `embeddedRecovery.ts`). Gloam gives **no recovery
phrase** ("Email, Google or passkey. No seed phrase."). Cloak's passkey makes the account directly and stores nothing.

## 4. Optional recovery, if testnet shows it's needed (not built)

### 4.1 Encrypted passkey backup (Gloam's layout)

- A random account seed, made on the device, stored on Cloak's server **encrypted under a key from the passkey's PRF
  output**. The server sees only an id, a token hash and ciphertext. Gloam's `passkeyWrap.ts` and `recovery.ts` are
  MIT-licensed and reusable with their notice.
- Each passkey wraps the same seed, so a person can **add a spare passkey** (another phone, a laptop, a security key)
  and **switch between iPhone and Android** by adding the new phone.
- It does **not** help someone who has lost every passkey: the backup opens only with one of them.
- Cloak then stores something (ciphertext), and runs a server people depend on to get in.
- **Never** let the backup open with a Google login alone: whoever controls that login, or breaks into the server, could
  open the account.

### 4.2 Recovery phrase (the last resort)

- Optional, in the account menu: **Show recovery phrase**. The account's secret as 24 words. Anyone with the words
  rebuilds the same account, with or without the passkey.
- Survives losing every passkey and the Google or Apple account. Nothing stored. Still quantum-safe (no public key).
- Whoever finds the words takes the money, and phishers ask for phrases. So: never shown by default, a plain warning,
  and the site never asks for it except on its own restore screen.

| | Lost one passkey, have another | Lost every passkey | Switch phones | Cloak stores |
|---|---|---|---|---|
| Today | ❌ | ❌ | QR or move the balance | nothing |
| 4.1 Encrypted passkey backup | ✅ | ❌ | ✅ | ciphertext |
| 4.2 Recovery phrase | ✅ | ✅ | ✅ | nothing |
| Both | ✅ | ✅ | ✅ | ciphertext |

Either can be added later on top of what's built, with no account moving: 4.1 needs a way to bring today's passkey
accounts into it (their seed is the passkey's own output, so the backup would hold that), and 4.2 shows the same secret.
