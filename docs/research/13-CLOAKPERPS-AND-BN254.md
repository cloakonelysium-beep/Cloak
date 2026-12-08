# Research 13: Cloaked Perps (as built) and the BN254 warning

Status: **research only, nothing built.** Written Dec 7, 2026. Read from `github.com/NECOKIZZ/CloakPerps` at `0771fc9` (Dec 3; branches `claude/gallant-bardeen-7a5gos` and `claude/tender-knuth-9lejoz`). Bob's question: Cloaked Perps pools people's funds and nets their orders, but its proofs are on BN254. Should it move to Starknet's stack, build our own on BN254 or BLS12-381 on Elysium, or wait?

**This corrects note 12**, which assumed Cloaked Perps was the seats design in `docs/PRIVATE-HYPERLIQUID.md`. The real product is a different design: a private pool with its own circuits.

## 1. What Cloaked Perps is (verified from the code)

- **A private pool on Elysium** (`CloakPerps.sol` + `PerpsBatches.sol` on one storage, `PerpsState.sol`), with **its own margin tree** (`MarginTree.sol`, Poseidon, depth 20). v0 takes USDC directly, not from Gloam's vault.
- **Its own four circuits** (`circuits/`), Circom:
  - `open`: spend margin into a position note, under the leverage and stop rules;
  - `own`: prove you hold a position, to close it;
  - `claim`: deposit + gain − loss becomes a new margin note;
  - `spend`: margin out.
- **The netting engine:** orders collect in batches of up to 96 per market and **net into one Hyperliquid order**, immediate-or-cancel. Every order gets the fill price. Stops and take-profits are public "cells" anyone can fire; the house takes fired positions over. A backup fund takes only losses past a position's whole deposit.
- **Custody:** `PoolCustody.sol` **on HyperEVM** *is* the pool's Hyperliquid account. It uses HyperEVM's live CoreWriter (`0x3333…3333`) and Circle's CoreDepositWallet. Trade-only agents need a delay to add and can be revoked at once. Money leaves **only back to the Elysium pool**, over the canonical bridge.
- **The trade link on Elysium** is `KeeperCore`: a trusted keeper places orders and reports fills until `ElysiumCoreWriter` ships (`docs/PRECOMPILES.md`).
- **What's private:** who holds anything, each margin note's amount, each position's deposit (so its leverage), and which positions belong together. **What's public:** each order (market, side, size, limit, stop, take-profit), its fills and outcome, as one anonymous entry.
- **Status:** v0, testnet, not deployed, not audited, **development proving keys**. Mainnet needs "a public phase 1 and a multi-party phase 2", i.e. a trusted-setup ceremony.

## 2. Where BN254 sits

**All four proofs are Groth16 on BN254**, made with snarkJS:
- `scripts/setup.ts` runs `snarkjs powersoftau new bn128` and `groth16 setup`;
- the verifiers carry BN254's `r` and `q` and call the pairing precompile;
- `src/sdk/prove.ts` uses `snarkjs.groth16.fullProve`;
- Poseidon comes from `poseidon-solidity`, BN254's field.

| A forged proof of… | What it does |
|---|---|
| `spend` | Withdraws USDC with a note that never existed: **drains the pool's USDC on Elysium** |
| `claim` | Claims a gain that never happened as new margin, then spends it: **drains the pool and the backup fund** |
| `open` | Opens past the leverage cap or without a real stop, pushing losses onto the backup fund |
| `own` | Closes someone else's position |

So Cloaked Perps is **more exposed than Cloak's swaps**, not less: it holds its own pool, there's no Gloam cap on it, and every money path is a BN254 proof. `PoolCustody` limits the Hyperliquid float (it only sends money back to the pool), but the pool itself is the prize.

## 3. The big advantage: nothing is deployed

Gloam's vaults can't swap their verifier, so moving them means new vaults and users moving their balances (note 10). **Cloaked Perps has no users, no deployment and no ceremony yet.** It can choose its proof system **now, at no migration cost.** And since it would need a multi-party ceremony before mainnet anyway, a hash-based system **saves that ceremony** rather than adding work.

**Most of the code doesn't care about the proof system:**
- the netting engine and batches, stops, cells, the house, the backup fund and float rules (`PerpsBatches.sol`, most of `CloakPerps.sol`, `PerpsState.sol`);
- `PoolCustody` on HyperEVM;
- the keeper and relay;
- the app;
- the simulations (`sim/`) and the rules model.

**What would change:** the four circuits, the four verifiers, `MarginTree`'s hash, and `src/sdk/prove.ts` and `notes.ts`. The `verifyProof` calls are already in four clear places in `CloakPerps.sol` (lines 145, 182, 223, 383).

## 4. The options

| | Keep BN254 | BLS12-381 on Elysium | Hash-based proofs, verified on Elysium | **Move to Starknet** |
|---|---|---|---|---|
| Fixes the forged-proof danger | No | Partly; quantum breaks it; Vitalik flags it | Yes | Yes |
| Work | None now, then a ceremony | Circuits recompiled for a new field, new Poseidon, a ceremony, and a Solidity verifier on EIP-2537 (snarkJS's verifier template is BN254-only), plus Elysium's EIP-2537 support is unconfirmed (note 11) | New circuits in a STARK stack, plus an **on-chain STARK verifier on Elysium** | Pool logic rewritten in Cairo; margin privacy from STRK20 |
| Maturity | Proven | Proven elsewhere (Zcash) | **Weak.** I know of no audited EVM STARK verifier without a BN254 "wrap" at the end (RISC Zero and SP1 wrap in BN254, the trap in note 11). StarkWare's own Ethereum verifier exists but is heavy and theirs | STRK20 is live and audited. **Custom private logic is not yet open:** Starknet's client-side proving runs Cairo in a virtual OS built for the privacy pool, "only a subset of syscalls and builtins", and how other apps plug in isn't documented |
| Verdict | Testnet only | **No**: rebuild twice | Watch, don't build | **Promising, with a redesign** (below) |

### The Starknet version, without custom circuits
Starknet can't run our four circuits privately today, but most of them may not be needed there:
- **Margin = private USDC in STRK20.** That replaces the margin tree and `spend`.
- **Each position = a fresh one-time Starknet account**, funded from STRK20, the way Gloam already cashes out (`cctpOut.ts`). The account itself proves ownership with its signature, replacing `own`. Each one is new, so positions stay unlinked to each other and to the user.
- **The pool contract in Cairo** keeps the same rules, batches, cells and fund, **in public**: the rules don't need privacy, only the owners do. That replaces `open`'s rule checks with plain contract code.
- **Claims** pay deposit + gain − loss back to the user's private STRK20 account, replacing `claim`.
- **Hyperliquid:** the same keeper and `PoolCustody` on HyperEVM. Its "home" changes from the Elysium bridge to Circle's bridge to Starknet, which Gloam already runs both ways.

**What it gives up, honestly:**
- **Each position's deposit, and so its leverage, becomes visible.** Funding a one-time account shows the amount. Today's `open` proof hides it. Standard deposit sizes (1, 2, 5 × 10ⁿ, as in Cloak's batch rounds) blur it.
- **STRK20's trust model:** the auditor key, deposit screening, and the proving service that sees transactions (note 12).
- **Settlement crosses chains** (Starknet ↔ HyperEVM via CCTP, about 0.12% plus forwarding per hop), batched, never per trade.
- Starknet accounts still sign with an elliptic curve. Starknet's planned L1 brings hash-based signatures (testnet ~mid-January, mainnet Q1 2027, both targets).

**What it gains:** no BN254, no trusted setup, no ceremony, an audited privacy pool, and less custom cryptography of our own to audit.

> **Update Dec 7:** Gloam is looking at hash-based proofs checked directly on chain, keeping Poseidon over BN254's field. If that stack can be used for other circuits, Cloaked Perps could use it and stay on Elysium with private leverage. Ask Duke first; the Starknet spike is the fallback. See note 14 section 4.

## 5. Recommendation

1. **Keep building v0 on testnet as is.** The netting engine, custody, keeper, rules and simulations are the hard part, and they carry over whatever proof system wins.
2. **Don't run a BN254 ceremony and don't deploy to mainnet on BN254.** If anything goes to mainnet before the move, treat it as "pocket change": a hard cap on total margin.
3. **Spike the Starknet version on Sepolia:** STRK20 margin, one-time position accounts, the pool in Cairo, `PoolCustody` re-homed to CCTP. Two questions decide it:
   - is visible leverage acceptable with standard deposit sizes;
   - does STARK proving for STRK20 work from the relay and device at the speed traders need.
4. **Ask StarkWare (or Starknet's privacy team)** whether apps can add their own private logic to client-side proving, and when. If yes, the four circuits can be rewritten in Cairo and keep private leverage.
5. **Elysium stays home for launches and $CLOAK.** Perps' fees come back to the buyback.

## Sources
- CloakPerps repo `0771fc9`: `README.md`, `docs/PROTOCOL.md`, `docs/SPEC.md`, `docs/PRECOMPILES.md`, `scripts/setup.ts`, `contracts/verifiers/*.sol`, `contracts/custody/PoolCustody.sol`, `contracts/CloakPerps.sol`, `src/sdk/prove.ts`
- Starknet privacy: [architecture](https://docs.starknet.io/build/starknet-privacy/architecture), [proof generation](https://docs.starknet.io/build/starknet-privacy/proving), [Scalable Compliant Privacy on Starknet (ePrint 2026/474)](https://eprint.iacr.org/2026/474), [S-two](https://starkware.co/blog/s-two-prover/), sequencer PRs [#15142](https://github.com/starkware-libs/sequencer/pull/15142) and [#15213](https://github.com/starkware-libs/sequencer/pull/15213)
- Notes 08–12 in this folder
