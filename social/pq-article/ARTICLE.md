# Before the Curve Breaks

[Image: cover]

Every secret onchain is a bet on math.

The bet is simple. Some problems are so hard that no computer will ever solve them. Your wallet is safe because nobody can work backwards from your public key to your private one. Your private balance is safe because the proofs that check it can't be forged.

For most of crypto's history, that bet has held. This month it got harder to make.

On 6 December the Ethereum Foundation said the BN254 curve should be treated as insecure, even against ordinary computers. BN254 sits under a large share of the zero-knowledge proofs in use today, including the ones that check private balances on Elysium.

Further out, there's a bigger problem. Quantum computers. A large enough one could break the elliptic curves under almost every wallet and almost every encryption scheme crypto uses.

We won't pretend we don't see it. This is our plan.

## Where we stand today

Before the plan, the facts.

**Sealed-bid launches don't use BN254.** Bids are locked with hashes, not curve proofs. Launches, pools and fees are unaffected.

**Private balances use BN254 proofs today.** BN254 checks that private transactions follow the rules. It isn't what hides them. Even if the curve fell, your private history would stay private.

**No attack has been published**, and no forged proof has been seen on any network.

**Deposit limits cap what any single problem could reach.** We're keeping them where they are.

[Image: where we stand]

## The problem with "quantum-proof"

You'll see a lot of projects call themselves quantum-proof in the coming months. Most of them aren't.

A system is only as strong as its weakest key. If your trades are signed with an ordinary wallet, your funds sit behind an ordinary bridge, or your account is made from an ordinary signature, the label means very little.

So we won't call Cloak quantum-proof. Wallets on every EVM chain still rely on today's signatures, and that isn't something any one app can fix alone.

What we can do is move every part of Cloak we control off the old math, one piece at a time, and be exact about what each piece covers.

That's the migration. Three parts, each shipped and announced on its own.

## Part one. Post-quantum sealing

**Status. Built and on testnet.**

When you pay someone privately on Cloak, the payment is sealed so only they can open it. Today that seal uses elliptic-curve encryption.

That has a weakness people don't talk about enough. Anything posted onchain stays there forever. Someone could record every sealed payment today and wait for a quantum computer that can open them. Harvest now, decrypt later.

Part one closes that door.

Every payment to a new Cloak address is now sealed twice. Once with today's encryption, and once with ML-KEM-768, the post-quantum standard published by NIST in 2024. Opening a payment needs both keys. Breaking one isn't enough.

[Image: double seal]

**Your new address comes from the same wallet you already use.** Sign in as you always have and your post-quantum address is there. Same on every device, nothing new to back up.

**Your own change is always sealed post-quantum.** When you send, the leftover note that comes back to you carries the power to spend it. That's where sealing matters most, so it never falls back to the old format.

**Old addresses keep working.** Anything sent to a classic address still arrives. The app will show a warning when you pay one and ask the person for their new address. Balances, history and old payment links don't change.

**Nothing silently downgrades.** If a post-quantum address is damaged, the payment stops with an error. It never quietly seals the old way instead.

There's a cost. A post-quantum payment carries a bigger message, so it uses more gas. Cloak's relay still pays it for you.

## Part two. Hash-based proofs

**Status. In design.**

This is the big one.

The proofs that check private transactions move from BN254 to hash-based proofs. No curve, no trusted setup. Their security rests on hash functions, which hold up against ordinary and quantum computers alike.

Proofs can't be swapped inside a live vault. That's by design, because a vault whose rules can be changed by someone isn't private. So part two means new vaults.

Before anything goes live, we'll publish the design and a simple way, inside the app, to move your balance privately from the old vault to the new one.

**No rush, and no public withdrawal needed.** You won't have to pull your funds out into the open to move them.

[Image: old vault to new vault]

## Part three. A quantum-safe way to sign in

**Status. Planned.**

Today your private account is made from your wallet's signature. That's convenient. It also means a future quantum computer that can work out your wallet's private key could rebuild your private account too.

Part three adds a new way in. A passkey sign-in, with Face ID or a fingerprint, whose account keys come from a secret no quantum computer can rebuild. Recovery words as a backup.

Sign-in with Google or email is coming too, for an easier start.

Wallet sign-in stays exactly as it is for anyone who wants it.

[Image: sign-in options]

## What this covers and what it doesn't

**Covered after part one.** Private payments recorded today can't be opened later by a quantum computer that breaks only today's encryption.

**Covered after part two.** Private balances are checked by proofs that don't depend on any curve.

**Covered after part three.** Your private account no longer depends on your wallet's key.

**Not covered by Cloak alone.** The wallets and signatures every EVM chain runs on. That needs the chain itself to move, and we'll follow as it does.

## A warning

Migrations are when scammers get busy.

**Cloak will never ask for your keys, your notes, or a "migration" signature in a DM.** Any move happens in the app at oncloak.xyz, announced here first. If someone messages you about migrating your funds, it isn't us.

## The timeline

**Part one. Post-quantum sealing.** Live on testnet now. Mainnet [DATE].

**Part two. Hash-based proofs.** Design published [DATE]. Live date to follow.

**Part three. Passkey sign-in.** Date to follow.

We'll mark each part here as it lands.

---

Every secret onchain is a bet on math.

We'd rather not wait to find out which bets lose.

## References

* Ethereum Foundation, [TITLE OF BN254 STATEMENT], December 2026,
[LINK]
. 
* NIST, "FIPS 203, Module-Lattice-Based Key-Encapsulation Mechanism Standard," August 2024,
https://csrc.nist.gov/pubs/fips/203/final
. 
* NIST, "Post-Quantum Cryptography," accessed December 2026,
https://csrc.nist.gov/projects/post-quantum-cryptography
. 
* Peter Shor, "Algorithms for quantum computation, discrete logarithms and factoring," 1994. 
* Cloak Documentation, accessed December 2026,
https://oncloak.xyz/docs
. 
