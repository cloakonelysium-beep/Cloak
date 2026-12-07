# Research 08: the BN254 warning (Dec 6) and what it means for Cloak

Status: **research only, nothing built.** Written Dec 7, 2026. Bob asked: research it, check it against Cloak's code, and find where Cloak can move first. Everything below is marked **verified** (read from the source or the chain) or **claimed** (someone said it; not proven).

## 1. What happened, verified vs claimed

| Claim | Status | Source |
|---|---|---|
| The Ethereum Foundation says "BN254 should now be treated as insecure, including against classical, non-quantum attackers" | **Verified** (the post exists; authors Justin Drake and Antonio Sanso, Dec 6) | [EF blog](https://blog.ethereum.org/2026/12/06/bn254-security-warning) |
| Tornado Cash users should "calmly withdraw", one transaction per deposit, to fresh addresses. RAILGUN and Privacy Pools also depend on BN254. "Ethereum L1 is not at risk" | **Verified** (in the post) | same |
| The post gives **no attack, no security level in bits and no cost** | **Verified** (the whole post was read) | same |
| BN254 was already about **78 bits**; "whisper networks" point to elliptic curves being weakened; BN254 "might drop to ... 60 bits?"; "safe for pocket change but breakable at very high cost"; BLS12-381 is "no longer comfortably safe" | **Claimed** (Vitalik's opinion, from rumours he can't source) | Vitalik on X; [Cointelegraph](https://cointelegraph.com/news/cryptography-behind-tornado-cash-can-no-longer-be-trusted-ef-says) |
| A "material chance" that draining Tornado "with a single forged proof" costs far less than the ~$480M it holds | **Claimed** (Drake) | Cointelegraph |
| Pushback: Ledger's CTO says the 78-bit estimate rests on unreviewed research and ignores the memory needed; PLONK co-creator Ariel Gabizon doubts the new weakening would add to BN254's existing weakness | **Verified** that they said it | Cointelegraph |
| Background: the NSA, CISA and ONCD advisory (Dec 2) cites "recent discoveries" privately disclosed by AI companies. Eight companies (Anthropic, OpenAI, Google, Microsoft and others) backed post-quantum migration (Dec 3). The agencies say it is not an immediate, widespread threat | **Verified** (news coverage; the algorithms are not named) | [CSO](https://www.csoonline.com/article/4256210/nsa-urges-immediate-post-quantum-shift-after-ai-labs-report-cryptography-breakthroughs.html), [AP via ITV](https://www.itv.com/news/2026-12-03/openai-anthropic-and-google-back-us-push-to-tighten-digital-security-standards) |
| Vitalik (Dec 4): in the short term keep using pairing-based privacy protocols "but keep less money in them"; then move privacy protocols to EIP-8288 (a recursive STARK for signature and proof checks; draft, no date) with leanPCS | **Verified** that he said it; EIP-8288 is a draft | [Decrypt](https://decrypt.co/384656/tornado-cash-users-told-to-calmly-withdraw-as-ethereum-foundation-flags-bn254-flaw), [TokenPost](https://www.tokenpost.com/news/technology/59019) |
| **Gloam has said nothing yet.** Their research page still ends at the Dec 3 quantum post | **Verified** (read Dec 7) | [gloam.trade/research](https://gloam.trade/research) |

**Fair reading:** no forged proof has been seen anywhere. The EF has lowered BN254's status on the strength of rumours plus a known, already reduced security margin. Serious cryptographers dispute the numbers. But the advice is the same either way: **treat BN254 proofs as forgeable by a well-funded attacker, and limit what they protect.**

## 2. Why a BN254 break means forged proofs (standard cryptography)
Groth16 proofs are checked against public keys made in a trusted setup. Whoever knows the setup's secret (the "toxic waste") can make proofs that pass for **false statements**. The secret is hidden behind discrete logarithms on the curve, so an attacker who can compute discrete logs on BN254 can recover it from the public keys. Then **one forged "unshield" proof can withdraw everything a vault holds**, without any note.

## 3. Cloak's exposure, read from the code

| Part | BN254? | If proofs can be forged | Code |
|---|---|---|---|
| Gloam's vault on Elysium (HYPE, USDC, KNTQ, private $CLOAK) | **Yes**: Groth16 on BN254 (snarkJS verifiers, BN254 constants), Gloam's own README says so | One proof can take up to `deposited[asset]` of each asset | `vendor/gloam/contracts/src/verifiers/final/*`, `ShieldPoolCore.sol:456` |
| `CloakLaunchVault`, `CloakEcosystemVault` (and the V2s on testnet) | **Yes** (Gloam's engine and keys) | Same | `contracts-gloam/src` |
| Private swaps, batch rounds, private bids, receive boxes, links, withdrawals in pieces | **Yes** (they all spend notes with vault proofs) | Bounded by the vaults above | same |
| `CloakFundsGate` (allocation gates), `CloakReceiptCheck` (receipts) | **Yes** (Gloam's final keys) | A fake "I hold X privately" gets a wallet into a gated sale, or a fake receipt | `GloamFundsVerifierFinal.sol`, `GloamReceiptVerifierFinal.sol` |
| **Sealed-bid launches, clearing price, pools, LP lock, fees, drops** | **No.** Bids are keccak commitments plus a drand timelock | Unaffected | `CloakAuction.sol:240` (`commitmentOf`) |
| drand timelock on sealed bids | No (BLS12-381) | If BLS12-381 weakens, bids could be opened **early**, not stolen | `tlock-js` |
| Commitments and nullifiers | No (Poseidon, a hash) | Unaffected | — |
| Note sealing (P-256), wallets (secp256k1) | No (other curves) | Only the general "curves weakened" rumour, no specific warning | `packages/sdk/src/core/gloam.ts` |

**What's at stake on Elysium today, verified on chain** (`eth_getBalance` and `balanceOf` at block 18,860,809, Dec 7):

| Vault | HYPE | USDC | KNTQ | $CLOAK |
|---|---|---|---|---|
| Gloam's vault `0x89d3…2164` | 5.468 | 17.08 | 0.073 | 3,346,384 |
| `CloakLaunchVault` `0x8490…1726` | 0 | 0 | 0 | 0 |
| `CloakEcosystemVault` `0x5ab0…046d` | 0 | 0 | 0 | 0 |

The launch vault's launch-token balances weren't checked. That's a few hundred dollars at most. **The deposit caps bound the worst case:** `total` caps the net amount in the vault (`deposited[asset]` goes up on deposit and down on withdrawal), so a forged drain can't take more than the caps allow (HYPE 600, USDC 25,000, KNTQ 70,000 as of Nov 30). In Vitalik's terms, Cloak's balances are "pocket change": far cheaper than any plausible attack. **The risk grows only if caps rise or big balances come in.**

**The verifier can't be swapped on a live vault.** Gloam's `VaultOwnerGuard` never lets a verifier change through, by design. So **moving off BN254 means new vaults, and every user moving their balance across.** That move is app work, and it's where Cloak can lead.

## 4. Where Cloak can go first

### This week (no contract code)
1. **Publish a clear statement first.** Most privacy apps will be silent or vague. Say:
   - launches and sealed bids don't use BN254 and are unaffected;
   - private balances run on Gloam's BN254 proofs;
   - the exact amounts at stake (the table above, a public chain read);
   - caps bound the worst case;
   - "keep only small private balances until the move" (Vitalik's advice).

   Don't tell people to rush out: a public withdrawal links them, and the amounts are small.
2. **Hold every cap where it is.** Don't queue any cap raise on Cloak's vaults. Don't deploy `CloakLaunchVault2`, `CloakEcosystemVault2` or `CloakRouterV5` to mainnet as planned: they are new **BN254** vaults, and they would need moving again. Ask Gloam to keep theirs where they are (lowering is instant: `lowerDepositLimit`).
3. **Ask Gloam the three questions:** their target proof system, their timeline, and whether Cloak's launch and ecosystem vaults move with theirs. Offer Cloak's testnet and the end-to-end suite (`e2e-gloam`) as a testbed.
4. **Watch:** an alert on any vault withdrawal above a threshold, or any drop in `deposited` that the relay didn't send. It can't stop a drain, but it shortens the time to respond.
5. **Gated sales:** for now don't rely on `CloakFundsGate` for anything valuable, or add a public check beside it.

### Next (Cloak's own product work, needed whatever Gloam chooses)
6. **"Move my private balance"**: one flow that moves notes from an old vault to a new one privately (unshield to an escrow, shield into the new vault, through the relay, in pieces). Every BN254 pool in crypto will need this. Cloak can have it ready before Gloam's new vaults land.
7. **Bundle the quantum-safe account** (note 05): the same move can land in a new account whose keys aren't derived from a wallet signature. One migration fixes both problems.
8. **Launches keep running.** The sealed-bid launch is Cloak's core and doesn't touch BN254. Lead with that.

### Proof-system options (Gloam's call; Cloak's view)

| Option | Quantum-safe | Speed | Notes |
|---|---|---|---|
| Groth16 on **BLS12-381** (Elysium has EIP-2537; Cloak's own note of Nov 29 says it was checked on chain, though `SECURITY.md` still says it's unconfirmed, so recheck) | No | Fastest: same circuits, compiled for a different field, plus a new ceremony | Poseidon must be re-parameterised for the new field, so it's a new tree and new vaults anyway. Vitalik calls BLS12-381 "no longer comfortably safe", so it's a stopgap |
| **Hash-based proofs (STARKs)** verified in a contract | Yes (hashes only) | Slower: new proving stack, bigger proofs, more gas (to be measured; cheap Elysium gas helps) | Gloam already runs a STARK-checked pool on Starknet. That's where Gloam said it was heading on Dec 3 |
| Wait for **EIP-8288 / leanPCS** | Yes | Unknown: an Ethereum draft with no date, and Elysium would have to adopt it | Not a plan for 2026 |

**Recommendation:** push Gloam towards hash-based proofs directly, since the vaults must be rebuilt either way and a BLS12-381 stop means doing it twice. Use BLS12-381 only if the STARK route is months away *and* caps need to rise before then. Meanwhile Cloak builds the move flow (6–7), which every option needs.

## 5. Corrections to earlier notes
Notes 05 and 07 said the BN254 proofs were only at risk from a quantum computer. That's now out of date: treat them as at risk from a well-funded classical attacker. Both carry a pointer to this note.

## Sources
- [Ethereum Foundation: A security warning about the BN254 curve](https://blog.ethereum.org/2026/12/06/bn254-security-warning)
- [Cointelegraph](https://cointelegraph.com/news/cryptography-behind-tornado-cash-can-no-longer-be-trusted-ef-says) · [Decrypt](https://decrypt.co/384656/tornado-cash-users-told-to-calmly-withdraw-as-ethereum-foundation-flags-bn254-flaw) · [Shattered](https://shattered.io/bn254-insecure-ethereum-foundation-tornado-cash-railgun-privacy-pools-dec-6/)
- [TokenPost: Buterin backs leanPCS](https://www.tokenpost.com/news/technology/59019) · [Crypto Briefing](https://cryptobriefing.com/vitalik-buterin-backs-leanpcs-quantum-safe-ethereum/)
- [CSO: NSA urges immediate post-quantum shift](https://www.csoonline.com/article/4256210/nsa-urges-immediate-post-quantum-shift-after-ai-labs-report-cryptography-breakthroughs.html) · [The Hacker News](https://thehackernews.com/2026/12/nsa-urges-immediate-post-quantum.html) · [ITV / AP: the joint statement](https://www.itv.com/news/2026-12-03/openai-anthropic-and-google-back-us-push-to-tighten-digital-security-standards)
- [Gloam research](https://gloam.trade/research) · [Gloam repository README](https://github.com/gloamtrade/gloam) (Groth16 on BN254, Circom 2.1.6)
- On-chain reads: Elysium mainnet RPC `rpc.elysium.kinetiq.xyz`, block 18,860,809
