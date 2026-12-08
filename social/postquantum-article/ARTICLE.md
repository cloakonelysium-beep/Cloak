# Before the Curve Breaks

*Cloak's three-part plan to move off the old math, and exactly what each part covers.*

---

Every secret onchain is a bet on math.

The bet is simple. Some problems are so hard that no computer will ever solve them. Your wallet is safe because nobody can work backwards from your public key to your private one. Your private balance is safe because the proofs that check it can't be forged.

For most of crypto's history, that bet has held. This month it got harder to make.

On 6 December the Ethereum Foundation said the BN254 curve should be treated as insecure, even against ordinary computers. BN254 sits under a large share of the zero-knowledge proofs in use today, including the ones that check private balances on Elysium.

Further out there's a bigger problem: quantum computers. A large enough one could break the elliptic curves under almost every wallet and almost every encryption scheme crypto uses.

We won't pretend we don't see it. This is our plan.

## Where we stand today

Before the plan, the facts.

**Sealed-bid launches don't use BN254.** Bids are committed with hashes, not curve proofs. Launches, pools and fees are unaffected.

**Private balances use BN254 proofs today.** Those proofs check that private transactions follow the rules. They aren't what hides them. A zero-knowledge proof reveals nothing about its secrets, even to a computer that breaks the curve. If BN254 fell, the risk would be forged proofs, not exposed history. Your private history would stay private.

**No attack has been published,** and no forged proof has been seen on any network.

**Deposit limits cap what any single problem could reach.** We're keeping them where they are.

**We won't put new money behind the old curve.** No new BN254 vaults go to mainnet. Our next generation of vaults waits for the new proofs and ships once, on them.

## The problem with "quantum-proof"

You'll see a lot of projects call themselves quantum-proof in the coming months. Most of them aren't.

A system is only as strong as its weakest key. If your trades are signed with an ordinary wallet, your funds sit behind an ordinary bridge, or your account is made from an ordinary signature, the label means very little.

So we won't call Cloak quantum-proof. Wallets on every EVM chain still rely on today's signatures, and no single app can fix that alone.

What we can do is move every part of Cloak we control off the old math, one piece at a time, and be exact about what each piece covers.

That's the migration. Three parts, each shipped and announced on its own.

## Part one. Post-quantum sealing

**Status: built, tested, live on testnet.**

When you pay someone privately on Cloak, the payment is sealed so only they can open it. Today that seal uses elliptic-curve encryption.

That has a weakness people don't talk about enough. Anything posted onchain stays there forever. Someone could record every sealed payment today and wait for a quantum computer that can open them. Harvest now, decrypt later.

Part one closes that door.

**Every payment to a new Cloak address is sealed twice.** Once with today's encryption, and once with ML-KEM-768, the post-quantum standard NIST published in 2024. Opening a payment needs both. Breaking one isn't enough.

**Your new address comes from the wallet you already use.** Sign in as you always do and your post-quantum address is there. It's the same on every device, and there's nothing new to back up. It's also much longer, about 1,700 characters, so copy it or share the QR code instead of typing it.

**Your own change is always sealed post-quantum.** When you send, the note that comes back to you carries the power to spend it. That's where sealing matters most, so it never uses the old format, whoever you pay.

**Old addresses keep working.** The app now shows and shares only your new address, but your old one keeps receiving forever. Anything sent to it still arrives. If you pay someone's old address, the app warns you and suggests you ask them for their new one. Balances, history and old payment links don't change.

**Nothing silently downgrades.** If a post-quantum address is damaged, the payment stops with an error and nothing is posted. It never quietly seals the old way instead.

**There's a cost.** A post-quantum payment carries a bigger sealed message, about 4.5 KB instead of 1.7 KB, so it uses roughly twice the gas. You don't pay that. Cloak's relay covers it, as it does today.

**One honest limit.** Your post-quantum key is made from your wallet's signature. That's why there's nothing to back up, and it's also why the key is only as strong as your wallet. Part three removes that link.

## Part two. Hash-based proofs

**Status: built and tested. Not live yet.**

This is the big one.

The proofs that check private transactions move from BN254 to hash-based proofs. No curve and no trusted setup. Their security rests on hash functions, which hold up against ordinary and quantum computers alike.

The new vaults are built and tested. They use the same notes, the same rules and the same deposit limits as today's vaults. Only the proof changes. They go live after testnet runs and an outside review. We'd rather be late than ship new cryptography nobody else has checked.

Proofs can't be swapped inside a live vault. That's by design. Nobody, Cloak included, can change the proof checker of a vault once it's running, because a vault whose rules someone can change isn't private. So part two means new vaults.

Here's how the move will work.

- **We publish the design first,** before anything goes live.
- **New vaults open, old vaults stay open for withdrawals.** On the day of the switch, new deposits go to the new vaults only. Nothing is frozen and nobody is trapped. You can withdraw from the old vaults whenever you like, for as long as you like.
- **You move your balance in the app.** You won't have to withdraw to your own wallet and deposit again. Each move goes from the old vault to the new one in a single transaction, sent by Cloak's relay, so your wallet never appears. The amount of each move is visible, as with any cash out, so the app moves your balance in standard-size pieces spread over time.
- **No rush.** There's no deadline to move, and no admin ever touches your funds.

## Part three. A quantum-safe way to sign in

**Status: planned.**

Today your private account is made from your wallet's signature. That's convenient. It also means a future quantum computer that can work out your wallet's private key could rebuild your private account too.

Part three adds a new way in: **a passkey.** Sign in with Face ID or a fingerprint. Your private account is made from a secret held inside your passkey, with no wallet in between. There's no public key behind it for a quantum computer to work back from.

- **No recovery phrase, and nothing stored by us.** There are no words to write down and no backup on our servers. Your passkey is your account.
- **A new phone gets you straight back in.** Your passkey is saved, end-to-end encrypted, in Google Password Manager or iCloud Keychain. Sign in on your new phone and the same account is there.
- **One honest warning.** There's no password reset. If you lose your Google or Apple account and every device with the passkey, the account is gone. We'll say that plainly before you sign up.
- **One move, not two.** Wallet users will get a button, "Make my private account quantum-safe", that moves their balance into a passkey account. We'll time it with part two, so you only move once.

Sign-in with Google or Apple is coming too, for an easier start. We'll say exactly what it covers when it ships. The passkey is the quantum-safe way in.

Wallet sign-in stays exactly as it is for anyone who wants it.

## What this covers and what it doesn't

**After part one:** private payments recorded today can't be opened later by a quantum computer that breaks today's encryption alone.

**After part two:** private balances are checked by proofs that don't depend on any curve. A broken curve can't be used to forge a withdrawal.

**After part three:** if you use a passkey, your private account no longer depends on your wallet's key.

**Not covered by Cloak alone:**

- **The wallets and signatures every EVM chain runs on.** That needs the chain itself to move, and we'll follow as it does.
- **The timelock on sealed bids.** It keeps bids hidden until the reveal, and it relies on a different pairing curve. If that curve broke, someone could read bids early. They still couldn't take anyone's funds.

## A warning

Migrations are when scammers get busy.

Cloak will never ask for your keys, your notes, your passkey or a "migration" signature in a DM. We'll never ask you to type in a recovery phrase either. Passkey accounts don't have one. Any move happens in the app at oncloak.xyz, and it's announced here first. If someone messages you about migrating your funds, it isn't us.

## The timeline

**Part one. Post-quantum sealing.** Live on testnet now. Mainnet [DATE].

**Part two. Hash-based proofs.** Built and tested. Testnet [DATE], then mainnet after an outside review.

**Part three. Passkey sign-in.** Date to follow.

We'll mark each part here as it lands.

---

Every secret onchain is a bet on math.

We'd rather not wait to find out which bets lose.

---

## References

1. Ethereum Foundation (Justin Drake and Antonio Sanso), "[TITLE OF BN254 STATEMENT]," 6 December 2026, https://blog.ethereum.org/2026/12/06/bn254-security-warning.
2. NIST, "FIPS 203: Module-Lattice-Based Key-Encapsulation Mechanism Standard," August 2024, https://csrc.nist.gov/pubs/fips/203/final.
3. NIST, "Post-Quantum Cryptography," accessed December 2026, https://csrc.nist.gov/projects/post-quantum-cryptography.
4. Peter W. Shor, "Algorithms for quantum computation: discrete logarithms and factoring," Proceedings of the 35th Annual Symposium on Foundations of Computer Science, 1994.
5. Cloak documentation, accessed December 2026, https://oncloak.xyz/docs.
