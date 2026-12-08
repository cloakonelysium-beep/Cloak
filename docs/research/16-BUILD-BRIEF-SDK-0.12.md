# Research 16: build brief, Gloam SDK 0.12 (post-quantum addresses) on today's login

Status: **ready to build, as a brief for a separate build session on its own branch.** Written Dec 7, 2026. This is the **only** item decided for now. The login doors (note 15) and everything else wait.

Bob's decision: **keep today's login** (connect a wallet, derive every secret from its signature) and **upgrade to Gloam's SDK 0.12.**

## Goal
1. Cloak users can **pay** Gloam's new post-quantum addresses (`gloamr2.`). Today that fails.
2. Cloak users **get** `gloamr2` addresses of their own, with the ML-KEM key **derived from the same wallet signature**: no backup, and the same address on every device.
3. Nothing breaks for existing `gloamr1` users and links.

## Facts the builder needs (verified Dec 7, Gloam `main` `0a0f27b9`; Duke's reply in note 14)
- `@gloamtrade/sdk` is pinned to `0.7.0` in Cloak (`packages/sdk/package.json`). Target `0.12.0`, which pins `@noble/post-quantum` to exactly `0.7.1`.
- **Address format:** `gloamr2.` + base64url(65-byte uncompressed P-256 point | 1,184-byte ML-KEM-768 key), 1,674 characters. `gloamr1.` + base64url(P-256 SPKI), 130 characters. Prefixes are versions: `gloamr2` is final.
- **SDK API** (`packages/sdk/src/receiveTag.ts`):
  - `ReceiveKey = { tag, privateJwk, mlkemSeed?, createdAt }`. `mlkemSeed` is a 64-byte seed, base64url;
  - `receiveKeyTag({ privateJwk, mlkemSeed })` builds the address (`gloamr2` with a seed, `gloamr1` without);
  - `sealToReceiveTag(plaintext, tag)` seals to either format;
  - `openSealedTicket(sealed, key)` opens either; a post-quantum ticket needs the whole key, `mlkemSeed` included;
  - `isReceiveTag`, `isPostQuantumReceiveTag`, `classicReceiveTag`;
  - `generateReceiveKey({ postQuantum })` makes a **random** seed. **Don't use it for Cloak accounts** (below).
- **Sealing:** HKDF-SHA256 over the ML-KEM secret then the ECDH secret, info `gloam-pay-to-tag-v2` | ephemeral P-256 key | the tag's P-256 key | SHA-256(ML-KEM ciphertext). Opening needs both secrets.
- **Paying a `gloamr1` address** with 0.12 still seals a classic ticket, so 0.7.0 readers keep receiving. Old readers skip post-quantum tickets (bad length); only RPC errors stop a scan (Duke).
- **Sizes and gas:** a normal memo grows from 852 to 2,268 bytes (cap 3,155). `postMemo` on Elysium goes from ~45k to ~80k gas (102k at the cap). The vault transfer is unchanged.
- **Links:** short `/r#` links work only for `gloamr1`; `gloamr2` uses a long `#to=` link. QR codes over 600 characters need a denser code with low error correction.
- **@names** still resolve to `gloamr1` (Duke).

## The work

### 1. Bump the SDK
- `@gloamtrade/sdk` 0.7.0 → 0.12.0 in `packages/sdk` (and anywhere else it's pinned). Check the changelog for every breaking change between 0.7 and 0.12, not just the post-quantum one. Five minor versions passed (Nov 12 → Dec 3).

### 2. Derive the ML-KEM seed from the wallet signature
In `packages/sdk/src/core/gloam.ts`, next to `gloamKeysFromBytes` (line 141):
- the account's ML-KEM seed = HKDF-SHA256(ikm = the same account signature bytes, info = a **new, distinct label**, e.g. `"cloak-mlkem-seed-v1"`, length = 64);
- base64url it into `mlkemSeed`;
- build the account's `ReceiveKey` as `{ privateJwk: <today's receiveJwk>, mlkemSeed, tag: receiveKeyTag({ privateJwk, mlkemSeed }) }`;
- the P-256 half and the note seed must stay **exactly as today**, so existing balances and `gloamr1` addresses don't change. The account's `gloamr1` form is `classicReceiveTag(tag)`.

**Honest label in the UI:** "post-quantum sealing". Not "quantum-safe": the seed is only as strong as the wallet (note 14, section 3). Full safety comes with passkey accounts (note 15).

### 3. Accept and pay `gloamr2`
Every place that accepts only `gloamr1.` must accept `gloamr2.` (use the SDK's `isReceiveTag`):
- `packages/sdk/src/private/links.ts:350`
- `packages/sdk/src/core/gloamPrivate.ts:392`
- `apps/web/src/pages/Pay.tsx:53`
- then search the whole repo (`apps`, `packages`, `services`) for `gloamr1` and `RECEIVE_TAG_PREFIX`.

### 4. Receive on both
- Show the account's `gloamr2` address by default. Keep `gloamr1` working: old links and @names still point to it.
- The memo scan and sweep must open both ticket formats with the full key (`mlkemSeed` included).
- Escrows, receive boxes, payment links and batch payouts that post memos: check each posts the new format when paying a `gloamr2`.

### 5. Links and QR codes
- `gloamr2` → long `#to=` links; keep `/r#` short links for `gloamr1`.
- QR: switch to the denser, low-error-correction code above 600 characters. Test scanning on real phones.

### 6. Relay gas
- About 35k more gas per post-quantum memo. Check the relay's fee estimate and any fee taken "from what each action moves".

### 7. Tests
- Unit: the derived seed is deterministic (same signature → same `gloamr2`), distinct from the P-256 and note-seed derivations, and changes nothing for `gloamr1`.
- Round trips: pay `gloamr2` from Cloak and open in Gloam's app; pay a Cloak `gloamr2` from Gloam's app and open in Cloak; pay `gloamr1` with 0.12 and open with a 0.7.0 reader.
- A sweep with post-quantum and classic tickets mixed on the memo board, including malformed ones.
- Rerun the end-to-end suite (`e2e-gloam`) on testnet.

## Out of scope for this branch
- Passkey and Google login (note 15).
- Moving off BN254, new vaults, cap changes (notes 08–10). **Caps stay held; no new BN254 vaults.**
- Cloaked Perps (notes 12–13).

## Rules for the build session
- Testnet first. Don't deploy contracts. This is SDK and app work.
- Keep `gloamr1` working everywhere.
- Don't claim "quantum-safe" in any copy. Use "post-quantum sealing".
