# Research 22: one wallet, two signatures: the private account must not depend on the signature's form

Status: **research only, nothing changed.** Written Dec 8, 2026. Found while reading Gloam's commit `46bdfb8` ("Recovery: find wallet backups under either s, key new ones to low s", Dec 8 00:56). Code facts from Cloak `main` at `38f7bc9` and Gloam `main` at `871f795`. Touches the live wallet login (note 20 §4), so any fix is Bob's call. Fits the SDK work (note 16) and the Google / Apple door (note 20 §6).

## 1. In one paragraph
Cloak makes a user's whole private account from **the raw bytes of one wallet signature** (`gloamKeysFromSignature(sig)` = HKDF of the 65 bytes, `packages/sdk/src/core/gloam.ts:133`). But the same wallet, the same key and the same message can produce **more than one valid set of bytes**. If a user's bytes ever differ from the ones that made their account, the app opens **a different, empty account**. Their money isn't gone, it stays in the original account, but it looks gone until the original bytes come back. Gloam hit this in production with its backups and now handles it. Cloak has no such handling: no step that standardises the signature, and no check that a wallet signs the same way twice.

## 2. Three ways the bytes can differ

| # | What differs | Why | How likely on Cloak today |
|---|---|---|---|
| 1 | **The `s` value: low or high form** | An ECDSA signature `(r, s)` has a twin `(r, n − s)` that is just as valid. Ethereum's rule (EIP-2) prefers the low form, and most wallets write it, but not all. Gloam: "wallets differ on which they write" (`app/src/lib/recovery.ts:28–29`) | Rare, but Gloam saw it with real users |
| 2 | **The last byte, `v`: 27/28 or 0/1** | Two conventions for the same recovery bit. Some hardware wallets and libraries write 0/1 | Rare through MetaMask-style wallets, which give 27/28. Possible through other connectors |
| 3 | **Everything: a wallet that signs differently every time** | Wallets that don't sign deterministically (RFC 6979): some smart-contract and MPC wallets, and smart wallets whose signature is a passkey's P-256 signature, which is random each time | **The serious one.** Each session gives a new account. Money received in one session is unreachable in the next |

Gloam guards against all three: it reads only `r` and `s` (so `v` doesn't matter), keys new backups to the low-`s` form, looks for older ones under both forms, and **signs twice before turning recovery on**, refusing a wallet that "signs differently each time" (`recovery.ts:11, 255–300, 320–329`).

## 3. What a user would see

**Cases 1 and 2.** Ada made her account in MetaMask on her laptop. Later she connects the same key through a wallet that writes the other `s` (or the other `v`):
- the app shows an empty balance and a different private address;
- her notes are still in the vault, under her original account;
- switching back to the first wallet shows them again.

Nothing is lost, but it looks like a loss, and support can't explain it without knowing this.

**Case 3.** Ben connects a smart wallet whose signatures are random:
- each visit makes a new, empty account;
- anything paid to his private address in one visit is **unreachable** in the next, because the signature that made that account can't be produced again.

This one can cost money. Whether any such wallet can connect to Cloak today depends on the connectors offered (WalletConnect accepts almost anything); **the build session should test the common smart wallets.**

## 4. The fix (for the SDK session, Bob to approve)

The fix must not move anyone's existing account. So: **never change the bytes an existing account was made from; teach the login to find it under any form.**

1. **Refuse wallets that sign differently each time.** On first sign-in, ask for the account signature **twice**. If the two `(r, s)` pairs differ after standardising (step 2), stop: "This wallet signs differently each time, so it can't hold a Cloak private account. Use a passkey or another wallet." Costs one extra prompt, once per device. (Gloam does exactly this.)
2. **Work out every form of the signature:** as signed; with the other `s`; with `v` as 27/28 and as 0/1. At most four sets of bytes, all from one signature, no extra prompt.
3. **Find the account that has something in it.** Derive the account from each form and check which one has notes, memos or something waiting at receive address #1. Use that one, and remember on this device which form it was (a convenience, not a secret).
4. **Brand-new accounts** (no form has anything): make the account from the **low-`s`, `v` = 27/28** form, so every future sign-in agrees.
5. **Keep it in one place:** a `gloamKeysFromWalletSignature(sig, hasFunds)` next to `gloamKeysFromSignature` in `packages/sdk/src/core/gloam.ts`, used by `GloamCore.unlock` (`gloam.ts:180`) and `GloamPrivate.unlock` (`gloamPrivate.ts:213`). Don't change `gloamKeysFromSignature`: claim links and tests rely on it.

Tests:
- the same key gives the same account whether the wallet writes low or high `s`, `v` = 27 or 0;
- an existing account made from a high-`s` signature is still found;
- a new account is always made from the low-`s` form;
- a random-signing wallet is refused, and nothing is derived from it.

## 5. Where else it matters
- **The SDK 0.12 build (note 16):** the ML-KEM seed is derived from the same signature bytes, so it must use whichever form step 3 picks, or the `gloamr2` address would change with the form.
- **The Google / Apple door, C1 (note 20 §6.1):** the account comes from a provider wallet's signature. Ask Privy or Turnkey whether their signatures are deterministic and always low-`s`, and apply the same steps.
- **The passkey door (note 20 §5):** not affected. The PRF output is a single fixed 32-byte value with no alternative forms.
- **Gloam's way, C2b (note 20 §6.6):** not affected. A random seed has no forms.

## 6. Open questions
1. Which wallets that Cloak's connectors allow write high `s`, `v` = 0/1, or random signatures? Test MetaMask, Rabby, Coinbase Wallet (normal and smart), a Ledger through MetaMask, WalletConnect mobile wallets, and a Safe.
2. Is any existing mainnet account made from a high-`s` or `v` = 0/1 signature? Not visible on chain (the signature is never published), so step 3's lookup is what finds them.
3. Should the "signs twice" check also run for users who already have an account, or only on a device's first sign-in?

## Sources
- Gloam `46bdfb8` and `app/src/lib/recovery.ts` at `871f795` (lines 11, 28–32, 255–300, 320–329), MIT-licensed
- Cloak `packages/sdk/src/core/gloam.ts:132–181`, `packages/sdk/src/core/gloamPrivate.ts:200–215`
- EIP-2 (low-`s` signatures); RFC 6979 (deterministic ECDSA)
