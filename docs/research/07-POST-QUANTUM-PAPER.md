# Cloak and quantum computers

*A plain explainer for Cloak's users and partners. Draft, Dec 5, 2026. The internal analysis behind it is `05-POST-QUANTUM.md`. Lines marked [to confirm] must be checked before this is published.*

> **Update, Dec 7:** the Ethereum Foundation now says BN254, the curve under these proofs, should be treated as insecure **against ordinary (non-quantum) attackers too**. See [note 08](08-BN254-WARNING.md); the proof rows below are out of date until this note is revised.

---

## The short answer

- **Nothing changes for you today.** No computer exists that can break the cryptography Cloak uses.
- **Your past private activity stays private** against the main risk people worry about. Cloak's proofs reveal nothing, and the record on chain holds hashes, not secrets.
- **Two things are worth fixing early, and they're being fixed:** encrypted messages that could be stored now and opened later, and how a private account is tied to a wallet.
- **Nobody honest can call a blockchain privacy system "quantum-proof" today.** Not Cloak, not Gloam, not anyone. What we can do is name the risks and move on each one before it's real.

## 1. What a quantum computer would break

Most of crypto rests on **elliptic curves**: the maths behind wallet signatures, encryption keys and most zero-knowledge proofs. A large enough quantum computer could solve elliptic-curve problems, and with them:
- **forge signatures**: act as a wallet whose public key it has seen;
- **open encrypted messages** sealed to an elliptic-curve key;
- **forge proofs** in proof systems built on curve pairings.

It would **not** meaningfully break **hashes** (SHA-256, keccak, Poseidon) or **symmetric encryption** (AES-256). The best known quantum attack on these only halves their strength, which still leaves them out of reach.

**When?** Nobody knows. Standards bodies aren't waiting:
- the US standards agency (NIST) plans to deprecate today's public-key algorithms after 2030 and disallow them after 2035;
- Ethereum's quantum-resistance plan targets about 2029 for its core pieces.

## 2. How Cloak is built, and what's exposed

| Part of Cloak | Built on | Exposed to a future quantum computer? |
|---|---|---|
| Your private balance (notes in the vault) | **Hashes** (Poseidon commitments) | **No.** A note on chain is a hash of a secret only you hold |
| Proofs that spend your notes | Zero-knowledge proofs on an elliptic curve (Groth16, BN254) | **Past proofs: no.** They reveal nothing, now or later. **Future proofs: yes**: a quantum computer could forge new ones. The fix is hash-based proofs, the path Gloam has announced |
| Sealed messages that tell you a payment arrived | Elliptic-curve encryption (P-256) | **Yes, "store now, open later"**: someone could save them today and open them in the future. Gloam is rolling out double sealing with **ML-KEM-768** (the new post-quantum standard) together with P-256 |
| How your private account is unlocked | One signature from your wallet | **Yes.** See section 3 |
| Wallets, owner keys and contracts' admin keys | Elliptic-curve signatures (every EVM chain) | **Yes, chain-wide.** It's fixed at the chain level (post-quantum accounts), not by any one app |
| Sealed bids | drand timelock (BLS12-381) | Only **during** bidding, by someone with a working quantum computer at that moment. Once bidding closes every bid is opened anyway, so storing them gains nothing |
| Your connection to Cloak's site and relay | TLS | Recordings could be opened later and link an IP address to a trade. Fixed with hybrid post-quantum TLS (X25519 + ML-KEM-768) [to confirm: on for oncloak.xyz and the relay] |

## 3. The one Cloak owns: accounts unlocked by a wallet signature

Today, Cloak (like many privacy apps) makes your private account from one signature by your wallet. That's convenient: same wallet, same account, on any device, with no extra backup.

The catch: a wallet's public key is on chain once it has sent any transaction. A future quantum computer could recover the wallet's key from it, sign the same message, and open the private account.

**The plan [to confirm with Bob]:**
- **A quantum-safe private account:** keys from a random seed you back up, or a passkey, never from a wallet signature.
- **"Move to a quantum-safe account":** one button that moves your balance privately, inside the vault, to the new account.
- **A privacy gain today:** your private account is then no longer tied to your wallet at all.

## 4. What Cloak does, and when

**Now**
- Adopt Gloam's post-quantum (ML-KEM-768 hybrid) sealing for payment messages as soon as it ships in their SDK.
- Hybrid post-quantum TLS on Cloak's site and relay [to confirm].
- Say plainly what is and isn't quantum-safe, as this page does.

**Next**
- The quantum-safe private account option, and the private move to it.

**With the ecosystem**
- **Hash-based proofs (STARKs)** for the vaults, led by Gloam, whose vault engine Cloak runs on. Gloam's Starknet pool already uses STARK proofs. When the post-quantum vaults arrive, Cloak moves its launch and ecosystem vaults with them, and users move their balances privately.
- **Post-quantum wallets** through account abstraction, as Ethereum plans, once Elysium supports them. Cloak's owner keys move first.

## 5. Questions people ask

**"Can someone already store my private trades and read them later?"**
Not your notes, which are hashes, and not your proofs, which reveal nothing. The sealed payment messages and connection logs could be stored, which is why those two are fixed first.

**"Could a quantum computer steal from the vault?"**
In theory, by forging proofs, once a large quantum computer exists. That's the same for every system using today's zero-knowledge proofs, Zcash included. The answer is hash-based proofs before that day. Cloak follows Gloam's move to them.

**"Is my wallet safe?"**
Your wallet is as safe as Elysium's (and Ethereum's) signatures. That's the same for everyone on every EVM chain and gets fixed at the chain level. Using a fresh wallet that has never sent a transaction keeps its public key off chain, which helps.

**"Is Cloak quantum-proof?"**
No, and be wary of anyone who claims to be. Cloak is honest about where it stands and moves early on what it controls.

## Sources
- Gloam, [Private money that stays private after quantum computers](https://gloam.trade/blog/private-after-quantum) (Dec 3, 2026)
- NIST IR 8547 (final, Oct 2026), summarized by [Help Net Security](https://www.helpnetsecurity.com/2026/10/28/nist-post-quantum-cryptography-migration-roadmap/) and the [Cloud Security Alliance](https://labs.cloudsecurityalliance.org/research/csa-research-note-nist-ir8547-pqc-transition-20261030-csa-st/)
- Ethereum, [quantum resistance roadmap](https://ethereum.org/roadmap/security/quantum-resistance/)
