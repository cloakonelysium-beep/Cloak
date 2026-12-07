# Research 05: post-quantum and Cloak

Status: **research only.** Written Dec 5, 2026. Bob asked: how does post-quantum affect us, what is Gloam doing, which direction do we take.

> **Update, Dec 7:** the Ethereum Foundation now says BN254, the curve under these proofs, should be treated as insecure **against ordinary (non-quantum) attackers too**. See [note 08](08-BN254-WARNING.md); the proof rows below are out of date until this note is revised. The full fix in three parts is in [note 10](10-THREE-PART-FIX.md).

## In one paragraph
A large enough quantum computer (a "CRQC") breaks **elliptic-curve** cryptography: ECDSA, ECDH, pairings. It does **not** break hashes or AES-256 in any useful way. Nearly everything Cloak and Gloam do sits on elliptic curves, except the commitments. Nobody can say when a CRQC arrives. NIST's final transition report (IR 8547, Oct 2026) deprecates quantum-vulnerable public-key algorithms after **2030** and disallows them after **2035**; hybrid schemes are reportedly exempt. Ethereum's quantum-resistance plan targets about **2029** for core infrastructure, and moves user accounts to post-quantum signatures through account abstraction. **Two risks matter now, even with no quantum computer:** data recorded today and decrypted later ("harvest now, decrypt later"), and how Cloak derives private accounts from wallet signatures.

## What Gloam published (Dec 3, "Private money that stays private after quantum computers")
- **Notes are sealed with P-256 today.** They will be **sealed twice, with ML-KEM-768 and P-256** (hybrid); status "Rolling out". Addresses upgrade when the app updates, and old addresses keep working. The SDK and MCP ship in the same release.
- **Notes sent before the upgrade keep their old sealing.** Anyone who stored them can open them later.
- **Commitments** are hashes, so a quantum computer gets "no shortcut".
- **Proofs** on elliptic curves "will need replacing before a quantum computer could forge one". "Hash-based proofs are the path there", with no date. Gloam's Starknet pool already uses STARKs.
- "We won't call Gloam quantum-proof, and nobody honest can yet."
- **Not covered:** wallet signatures, migration or escape paths, and **accounts derived from wallet signatures** (below).

## Cloak's exposure, piece by piece

| # | Piece | Cryptography | What a quantum computer does | When it hurts | Who fixes it |
|---|---|---|---|---|---|
| 1 | **Private account from a wallet signature** (`gloamKeysFromSignature`: HKDF of an EIP-712 signature gives the note seed and receive key) | secp256k1 ECDSA | Any wallet that has sent a transaction has its public key on chain. A CRQC recovers the private key, **re-signs the same typed message** and rebuilds the private account: it spends every note and reads the whole private history | The day a CRQC exists. Theft, not just reading. **Hybrid note sealing doesn't help** | **Cloak** (and Gloam's app, if it derives the same way) |
| 2 | Note and memo sealing (memo board, payments, escrow payouts) | P-256 ECDH | Opens sealed notes: amounts, assets, and who paid whom | **Now** (harvest now, decrypt later): memos are on chain forever | Gloam (ML-KEM hybrid), then Cloak bumps `@gloamtrade/sdk` (pinned at 0.7.0 in the SDK) and seals its own memos the new way |
| 3 | Vault proofs (Groth16 on BN254), plus `GloamFundsVerifierFinal` and `GloamReceiptVerifierFinal` | Pairings, trusted setup | Recovers the setup's secret from the public keys and **forges proofs**, so it can drain vaults | Real time, once a CRQC exists. Past proofs leak nothing (Groth16 is perfectly zero-knowledge) | Gloam (hash-based proofs). Cloak follows with its own verifiers |
| 4 | Commitments and nullifiers | Poseidon (BN254 field) | Grover only: roughly halves security, still far out of reach | Not a practical issue | — |
| 5 | Sealed bids | drand tlock (BLS12-381 IBE) | Opens bids **during** bidding, so a quantum bidder could snipe | Real time only. Bids are public after reveal anyway, so harvesting gains nothing | Cloak, much later (drand would need a post-quantum timelock too) |
| 6 | Wallets, owner wallet, Safe, keeper, seat and receive-box owner keys | secp256k1 ECDSA | Signs as them: rules, guards and relayed calls | Real time | Elysium and Ethereum (account abstraction with post-quantum signatures). Cloak picks it up through the Safe and AA wallets |
| 7 | Site, keeper and relay connections (TLS) | X25519 / P-256 | A recording of relay traffic, decrypted later, ties **an IP address to each private trade, bid and withdrawal** | **Now** (harvest now, decrypt later) | Cloak's hosting: hybrid X25519MLKEM768 |
| 8 | Links, device cache, passcodes | AES-GCM, scrypt, HKDF | Grover only | Fine at 256-bit keys | — |

**The ranking that matters:** #1 and #7 are Cloak's own and can be done now. #2 comes from Gloam, and Cloak must adopt it. #3 and #6 are ecosystem-wide and slow, so watch them.

## Direction (recommended)

### Now (cheap, honest)
1. **Hybrid post-quantum TLS on `oncloak.xyz`, `testnet.oncloak.xyz`, `elysium.oncloak.xyz` and `keeper.oncloak.xyz`.** Check what each host negotiates today: in Chrome DevTools → Security, look for `X25519MLKEM768`, or run `openssl s_client -groups X25519MLKEM768 -connect keeper.oncloak.xyz:443` with OpenSSL 3.5 or later. Vercel and Render decide this at their edge. If either doesn't offer it, a CDN in front does (already on the roadmap as G1). This protects the **relay's IP-to-trade link**, the most private thing Cloak's servers see.
2. **Adopt Gloam's hybrid note sealing** as soon as their SDK ships it. Bump `@gloamtrade/sdk`, check that Cloak's escrows, receive boxes, payment links and batch payouts post the new memo format, and rerun the end-to-end parts.
3. **Wording.** Never say "quantum-proof". Say: "sealed with a post-quantum hybrid (ML-KEM-768); proofs and wallets move when the chain and Gloam do".

### Next (Cloak's own lever)
4. **A quantum-safe private account** that **isn't derived from a wallet signature.** Keys come from a random seed: a 24-word backup, a passkey, or the planned sign-in with Google, kept as a seed and *not* re-derived from the embedded wallet's ECDSA signature.
   - Add "Move to a quantum-safe account": private sends of every note to the new account, in pieces, inside the vault, all private.
   - This also **unlinks the private account from the wallet**, a privacy gain today. A stolen wallet key today also gives away the private account.
   - The cost is backup: losing the seed loses the account. It ties into `docs/specs/BROWSER-RECOVERY.md`.
   - **Tell Gloam:** their article doesn't cover this, and it's worth a joint note.

### Later (follow, don't lead)
5. **Hash-based proofs (STARKs) for the vaults.** That's Gloam's decision, and Cloak's vaults run Gloam's engine. When Gloam ships a post-quantum vault, Cloak's launch and ecosystem vaults and its funds and receipt verifiers move with it. Plan for a **migration**: new vaults, with users moving notes privately, as in item 4.
6. **Post-quantum wallets and owner keys** through account abstraction (Ethereum's path, if Elysium adopts it). Move the owner wallet and Safe once there's a post-quantum signer on Elysium.
7. **Sealed bids:** a post-quantum timelock or threshold scheme, once drand or another beacon offers one.

## What to tell people (a short public line)
"Cloak's private balances run on Gloam, which is rolling out post-quantum (ML-KEM) sealing for notes. Cloak's site and relay connections use hybrid post-quantum TLS [once checked]. Proofs and wallets on every EVM chain still rest on elliptic curves; the industry's path is hash-based proofs and post-quantum accounts, and Cloak will move with Gloam and Elysium. Nobody honest can call a chain-based privacy system quantum-proof today."

## Sources
- Gloam, [Private money that stays private after quantum computers](https://gloam.trade/blog/private-after-quantum) (Dec 3, 2026); [research index](https://gloam.trade/research)
- NIST IR 8547 summaries: [Help Net Security](https://www.helpnetsecurity.com/2026/10/28/nist-post-quantum-cryptography-migration-roadmap/), [CSA research note](https://labs.cloudsecurityalliance.org/research/csa-research-note-nist-ir8547-pqc-transition-20261030-csa-st/), [PostQuantum.com](https://postquantum.com/security-pqc/nist-ir-8547-final/). These are secondary sources; confirm dates against NIST's own text.
- Ethereum: [quantum resistance roadmap](https://ethereum.org/roadmap/security/quantum-resistance/), [pq.ethereum.org](https://pq.ethereum.org/)
- Code: `packages/sdk/src/core/gloam.ts` (key derivation, P-256), `vendor/gloam/contracts/src/verifiers/final/*` (snarkJS Groth16, BN254), `packages/sdk/package.json` (tlock-js, @gloamtrade/sdk 0.7.0)
