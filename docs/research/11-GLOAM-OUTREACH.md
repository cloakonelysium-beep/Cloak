# Research 11: the message to Gloam, BLS12-381 vs BN254, and the cost of hash-based proofs

Status: **research only, nothing built.** Written Dec 7, 2026. Follows notes 08–10. Bob's questions: what to send Gloam's founder, how BLS12-381 differs from BN254, why not just move to BLS12-381, and what moving to hash-based proofs costs.

## 1. The message to Duke (final, Dec 7)

> Hey Duke, Bob from Cloak here.
>
> The Ethereum Foundation's BN254 warning (Dec 6) has us looking hard at our private side. Cloak runs on Gloam's vault engine: our launch and ecosystem vaults, private swaps, batch rounds, private bids, receive boxes, allocation gates and receipts all use your Groth16-on-BN254 proofs. Our sealed-bid launches don't. We'd rather move with you than guess, so a few questions.
>
> **1. Your new post-quantum SDK (0.12.0: ML-KEM-768 + P-256, `gloamr2`)**
> We're on 0.7.0 and want to upgrade. Cloak can't pay `gloamr2` addresses today, so payments to new Gloam users fail. Before we build on it:
> - **Is it safe to integrate now, or still experimental?** Your own app has it behind `NEXT_PUBLIC_PQ_ADDRESSES`, but the SDK makes `gloamr2` by default. Which one reflects where you stand?
> - **Has the ML-KEM part had any outside review?** That covers the hybrid combiner and the `@noble/post-quantum` version you've pinned. Does the combiner bind both ciphertexts and both public keys, not just the two shared secrets?
> - **Is the `gloamr2` format final?** Or could the address or ticket format still change and break addresses people have already shared?
> - **What about older readers?** A `gloamr1` reader "refuses a post-quantum ticket as corrupt". Does it just skip it on the shared memo board, or can it stall a sweep? We have older readers running on our side.
> - **Size and cost:** how much larger are the addresses and memos, and what does that mean for gas on Elysium and for payment links and QR codes?
> - **Is the ML-KEM key derived the same way as the P-256 key?** If it comes from the same seed or wallet signature, the account is only as quantum-safe as that signature.
>
> **2. BN254**
> - What proof system are you moving the vaults to? Hash-based (STARK, as in your Dec 3 post) or a BLS12-381 stopgap? We'd lean towards going straight to hash-based, since a BLS12-381 stop means rebuilding twice.
> - **Will the check on chain be hash-based all the way?** Many STARK setups wrap the proof in a small BN254 proof to save gas, which would bring the same curve back.
> - **Will the new proofs be zero-knowledge?** Some STARK stacks don't hide their inputs by default, and we need notes and amounts to stay private.
> - What's the rough timeline?
> - Does Poseidon or the note tree change, meaning users have to move their notes?
> - Will the vault interface (`IGloamVault`) stay the same? That decides whether we just redeploy or have to rewrite contracts.
> - Should Cloak's vaults move alongside yours? Until then we're holding caps and not deploying any new BN254 vaults.
>
> We can offer our testnet and end-to-end test suite as a testbed for the new vaults and the migration.
>
> Thanks,
> Bob

**Why the SDK questions:** SDK 0.12.0 is four days old, makes `gloamr2` by default, yet Gloam's own app keeps it behind a flag. If the format changes or older readers stall on the new tickets, an upgrade could break payment links or memo sweeps. See note 09, section 4.

## 2. BLS12-381 vs BN254

Both are **pairing curves**, the kind Groth16 needs. BLS12-381 is the bigger, newer one, built because BN254's margin had already worn down. Same design, bigger lock.

| | BN254 | BLS12-381 |
|---|---|---|
| Field size | 254 bits | 381 bits |
| Strength | Designed for ~128 bits. ~100 after the 2016 attacks on the linked number field. Claimed ~78, possibly ~60 (Vitalik) | ~117–120 bits |
| Origin | In Ethereum since 2017 (precompiles 0x06–0x08) | Designed 2017 by Sean Bowe (Zcash) to restore the margin. Ethereum precompiles since 2025 (EIP-2537) |
| Used by | Tornado Cash, Gloam, RAILGUN, Privacy Pools | Ethereum validator signatures, Zcash, drand |
| EF, Dec 6 | "Treat as insecure" | Not named. Vitalik: "no longer comfortably safe" (opinion, unsourced rumours) |
| Gas to check a proof | Cheap | About the same for the pairing check |
| Size | Smaller | Larger points, more data per transaction |
| Browser proving | Faster | Slower |
| Quantum computer | Broken | Broken |
| In Cloak | Every private-side proof | drand's time lock on sealed bids only |

**Why size matters:** a pairing curve's security also rests on a number field about 12 times its size: roughly 3,000 bits for BN254 and 4,600 for BLS12-381. The 2016 attacks hit that field. BN254's is too small for comfort; BLS12-381's has margin.

## 3. Why not just move to BLS12-381

1. **It costs about the same as the real fix.** New circuits for a new field, Poseidon re-tuned, a new note tree, a new ceremony, new vaults, every private-side contract redeployed (note 10), every user moving.
2. **We'd do it twice.** Quantum computers break BLS12-381 too, so the vaults are rebuilt again later and users move again.
3. **The same cloud hangs over it.** Same family of curve, same family of attacks, more margin. Vitalik already flags it.
4. **Elysium support is unconfirmed in our own docs.** `docs/ROADMAP.md` says EIP-2537 was confirmed on chain Nov 29; `SECURITY.md:177` says unconfirmed. Recheck before relying on it.

**When it makes sense:** only if hash-based proofs are many months away **and** caps must rise before then. Today's exposure is a few hundred dollars with caps held (note 08), so there's no reason to pay for a stopgap.

## 4. What moving to hash-based proofs costs

**Gain:** no trusted setup (nothing to rebuild), safe against classical and quantum attackers.

| | Groth16 on BN254 | Hash-based (STARK) |
|---|---|---|
| Proof size | ~256 bytes | Roughly tens to hundreds of KB |
| On-chain check | ~200–300k gas | Often millions of gas; Elysium's cheap gas softens it. Measure |
| Proving in browser/phone | Seconds | Can be fast but needs more memory; depends on the stack |
| Maturity | Years in production | Fewer audited EVM verifiers; new code, new audits |
| Assumptions | Curve maths, now in doubt | Hashes only; some parameter choices rest on believed-but-unproven conjectures, so settings matter |
| Rebuild | — | Circuits rewritten, new vaults, new tree, everyone moves |

**Two traps** (both in the message): wrapping the STARK in a BN254 proof to save gas brings BN254 back; and some STARK stacks are not zero-knowledge by default.

## 5. Sealed-bid launches, for the record
Launches use no proofs, which is why the BN254 warning doesn't touch them. A sealed bid has two locks:
- **Commitment (keccak, a hash):** fixes the bid so it can't change; checked at reveal. Safe against classical and quantum attackers.
- **Time lock (drand, BLS12-381):** hides the bid until bidding closes. If it broke, someone could peek early and outbid. No theft, no fake bids, and nothing to gain by storing bids for later, because every bid is opened at the end anyway.
